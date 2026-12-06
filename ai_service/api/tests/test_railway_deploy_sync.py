"""Synchronous verification tests for Railway deployment prep, API-key guard, and Docker config.

Avoids FastAPI TestClient/AnyIO (which hangs on Windows sandbox socketpair).
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

from fastapi.routing import APIRoute

REPO_ROOT = Path(__file__).resolve().parents[3]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from ai_service.api.config import Settings
from ai_service.api.main import (
    InternalApiKeyError,
    create_app,
    extract_request_api_key,
    verify_internal_api_key,
)
from ai_service.api.services import AIServiceState


def test_settings_api_key_loading_and_repr_redaction() -> None:
    prev = os.environ.get("AI_SERVICE_API_KEY")
    secret_val = "test-internal-service-key-value"
    try:
        os.environ.pop("AI_SERVICE_API_KEY", None)
        cfg_none = Settings.from_env()
        assert cfg_none.api_key is None

        os.environ["AI_SERVICE_API_KEY"] = f"  {secret_val}  "
        cfg_set = Settings.from_env()
        assert cfg_set.api_key == secret_val
        assert secret_val not in repr(cfg_set)
    finally:
        if prev is None:
            os.environ.pop("AI_SERVICE_API_KEY", None)
        else:
            os.environ["AI_SERVICE_API_KEY"] = prev


def test_optional_internal_api_key_verification_modes() -> None:
    # 1. Local dev compatibility: unset/None key permits requests without headers
    verify_internal_api_key(None)
    verify_internal_api_key(None, x_api_key="anything")

    # 2. Configured key accepts X-API-Key, X-AI-Service-Key, or Authorization: Bearer
    expected = "my-secret-railway-key"
    verify_internal_api_key(expected, x_api_key=expected)
    verify_internal_api_key(expected, x_ai_service_key=expected)
    verify_internal_api_key(expected, authorization=f"Bearer {expected}")
    verify_internal_api_key(expected, authorization=f"bearer {expected}")

    # 3. Missing or wrong key raises InternalApiKeyError
    for kwargs in (
        {},
        {"x_api_key": ""},
        {"x_api_key": "wrong-key"},
        {"authorization": "Basic dXNlcjpwYXNz"},
        {"authorization": "Bearer wrong-key"},
    ):
        try:
            verify_internal_api_key(expected, **kwargs)
            raise AssertionError(f"Expected InternalApiKeyError for {kwargs}")
        except InternalApiKeyError:
            pass

    assert extract_request_api_key(authorization="Bearer abc123") == "abc123"


def test_health_is_public_and_secret_free_while_inference_routes_are_protected() -> None:
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"

    base = Settings.from_env()
    secret_val = "railway-secret-token-check"
    settings = Settings(
        shared_dir=base.shared_dir,
        jobs_path=base.jobs_path,
        artifacts_dir=base.artifacts_dir,
        default_career_model=base.default_career_model,
        warm_embeddings_on_startup=False,
        api_key=secret_val,
    )
    app = create_app(settings)
    app.state.ai = AIServiceState.initialize(settings)

    routes_by_path = {
        route.path: route
        for route in app.routes
        if isinstance(route, APIRoute)
    }

    health_route = routes_by_path["/health"]
    assert len(health_route.dependencies) == 0

    protected_paths = (
        "/resume/extract-pdf",
        "/nlp/extract-skills",
        "/nlp/normalize-skills",
        "/nlp/match-skills",
        "/career/predict",
        "/jobs",
        "/jobs/match",
    )
    for path in protected_paths:
        assert len(routes_by_path[path].dependencies) == 1, f"Expected auth dependency on {path}"

    class _DummyApp:
        def __init__(self, ai_state):
            self.state = type("State", (), {"ai": ai_state})()

    class _DummyReq:
        def __init__(self, ai_state):
            self.app = _DummyApp(ai_state)

    health_payload = health_route.endpoint(_DummyReq(app.state.ai))
    assert health_payload["status"] == "ok"
    assert secret_val not in str(health_payload)
    assert "api_key" not in health_payload


def test_dockerfile_and_dockerignore_railway_requirements() -> None:
    dockerfile = (REPO_ROOT / "ai_service" / "Dockerfile").read_text(encoding="utf-8")
    dockerignore = (REPO_ROOT / ".dockerignore").read_text(encoding="utf-8")

    assert "FROM python:3.12-slim" in dockerfile
    assert "COPY ai_service/api/requirements.txt" in dockerfile
    assert "COPY ai_service /app/ai_service" in dockerfile
    assert "SentenceTransformer('sentence-transformers/all-MiniLM-L6-v2')" in dockerfile
    assert "spacy download en_core_web_sm" in dockerfile
    assert "HF_HUB_OFFLINE=1" in dockerfile
    assert "TRANSFORMERS_OFFLINE=1" in dockerfile
    assert "uvicorn ai_service.api.main:app --host 0.0.0.0 --port ${PORT:-8000}" in dockerfile
    assert "/health" in dockerfile

    for excluded in (".venv*", "node_modules", ".env", "src", "server", "ai_service/data_pipeline/raw"):
        assert excluded in dockerignore
    assert "jobs_clean.jsonl" in dockerignore  # documented/kept intentionally in comment, not excluded

"""Shared SYNTHETIC fixtures for CareerAI NLP Engine tests."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

# Ensure repo root is importable regardless of pytest invocation working directory
_REPO_ROOT = Path(__file__).resolve().parents[3]
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from ai_service.nlp_engine.extractor.embeddings import get_active_embedding_backend
from ai_service.nlp_engine.extractor.spacy_pipeline import get_active_spacy_model_name

SHARED_DIR = _REPO_ROOT / "ai_service" / "shared"


def pytest_report_header(config) -> list[str]:
    """Always display active embedding and tokenizer backends in the pytest header."""
    del config
    try:
        emb_backend = get_active_embedding_backend()
    except Exception as exc:  # pragma: no cover - defensive header guard
        emb_backend = f"unavailable ({type(exc).__name__}: {exc})"
    try:
        tok_backend = get_active_spacy_model_name()
    except Exception as exc:  # pragma: no cover - defensive header guard
        tok_backend = f"unavailable ({type(exc).__name__}: {exc})"
    return [
        f"nlp_engine embedding backend: {emb_backend}",
        f"nlp_engine tokenizer backend: {tok_backend}",
    ]


@pytest.fixture(scope="session")
def nlp_output_schema() -> dict:
    return json.loads((SHARED_DIR / "nlp_output.schema.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="session")
def skill_match_output_schema() -> dict:
    return json.loads((SHARED_DIR / "skill_match_output.schema.json").read_text(encoding="utf-8"))


@pytest.fixture
def synthetic_resume_text() -> str:
    """SYNTHETIC resume text fixture for testing only."""
    return (
        "SYNTHETIC CANDIDATE RESUME: Full-Stack & ML Engineer. "
        "Proficient in Python, TypeScript, ReactJS, Node.js, and Postgres. "
        "Built data visualization dashboards with PowerBI and statistical analysis models. "
        "Containerized microservices using Docker and deployed on AWS."
    )


@pytest.fixture
def synthetic_job_description_text() -> str:
    """SYNTHETIC job description fixture for testing only."""
    return (
        "SYNTHETIC JOB POSTING: Junior AI/ML Engineer. "
        "Requirements: strong Python, SQL, Machine Learning, Deep Learning, "
        "Data Visualization, and Communication Skills. Kubernetes and FastAPI are a plus."
    )

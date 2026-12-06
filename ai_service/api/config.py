"""Configuration and Python import path setup for the RoleSpring AI service."""

from __future__ import annotations

import os
import sys
from dataclasses import dataclass, field
from pathlib import Path

API_DIR: Path = Path(__file__).resolve().parent
AI_SERVICE_DIR: Path = API_DIR.parent
REPO_ROOT: Path = AI_SERVICE_DIR.parent

SHARED_DIR: Path = AI_SERVICE_DIR / "shared"
DEFAULT_JOBS_PATH: Path = AI_SERVICE_DIR / "data_pipeline" / "outputs" / "jobs_clean.jsonl"
DEFAULT_ARTIFACTS_DIR: Path = AI_SERVICE_DIR / "career_models" / "artifacts"

SUPPORTED_MODEL_TYPES: tuple[str, ...] = ("svm", "traditional", "naive_bayes", "bilstm")
DEFAULT_CAREER_MODEL: str = "svm"
DEFAULT_MAX_PDF_BYTES: int = 5 * 1024 * 1024  # 5 MB
DEFAULT_MAX_PDF_PAGES: int = 25


def _parse_positive_int(raw_value: str | None, default: int, *, minimum: int = 1) -> int:
    if not raw_value:
        return default
    try:
        parsed = int(raw_value.strip())
    except ValueError:
        return default
    return parsed if parsed >= minimum else default


def ensure_python_paths() -> None:
    """Ensure both repository root and ai_service/ are on sys.path.

    `ai_service.nlp_engine` imports cleanly from the repository root, whereas the
    pre-trained `.joblib` artifacts in `ai_service/career_models/artifacts/`
    reference `career_models.preprocessing.text.clean_text` and require
    `ai_service/` on `sys.path` during unpickling.
    """
    for path in (AI_SERVICE_DIR, REPO_ROOT):
        path_str = str(path)
        if path_str not in sys.path:
            sys.path.insert(0, path_str)


@dataclass(frozen=True)
class Settings:
    """Runtime settings resolved from environment variables and relative paths."""

    shared_dir: Path
    jobs_path: Path
    artifacts_dir: Path
    default_career_model: str
    warm_embeddings_on_startup: bool
    max_pdf_bytes: int = DEFAULT_MAX_PDF_BYTES
    max_pdf_pages: int = DEFAULT_MAX_PDF_PAGES
    api_key: str | None = field(default=None, repr=False)
    api_title: str = "RoleSpring AI Service"
    api_version: str = "1.0.0"

    @classmethod
    def from_env(cls) -> "Settings":
        jobs_env = os.getenv("ROLESPRING_JOBS_PATH")
        artifacts_env = os.getenv("ROLESPRING_ARTIFACTS_DIR")
        model_env = os.getenv("ROLESPRING_DEFAULT_CAREER_MODEL", DEFAULT_CAREER_MODEL).strip()
        if model_env not in SUPPORTED_MODEL_TYPES:
            model_env = DEFAULT_CAREER_MODEL

        warm_env = os.getenv("ROLESPRING_WARM_EMBEDDINGS", "true").strip().lower()
        warm_embeddings = warm_env not in {"0", "false", "no"}

        max_pdf_bytes = _parse_positive_int(
            os.getenv("ROLESPRING_MAX_PDF_BYTES"),
            DEFAULT_MAX_PDF_BYTES,
            minimum=1024,
        )
        max_pdf_pages = _parse_positive_int(
            os.getenv("ROLESPRING_MAX_PDF_PAGES"),
            DEFAULT_MAX_PDF_PAGES,
            minimum=1,
        )
        raw_api_key = os.getenv("AI_SERVICE_API_KEY", "").strip()
        api_key = raw_api_key or None

        return cls(
            shared_dir=SHARED_DIR,
            jobs_path=Path(jobs_env) if jobs_env else DEFAULT_JOBS_PATH,
            artifacts_dir=Path(artifacts_env) if artifacts_env else DEFAULT_ARTIFACTS_DIR,
            default_career_model=model_env,
            warm_embeddings_on_startup=warm_embeddings,
            max_pdf_bytes=max_pdf_bytes,
            max_pdf_pages=max_pdf_pages,
            api_key=api_key,
        )

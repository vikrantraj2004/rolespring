"""FastAPI entrypoint for the RoleSpring Python AI Service."""

from __future__ import annotations

import hmac
import json
from contextlib import asynccontextmanager
from typing import Any, Literal

from fastapi import Body, Depends, FastAPI, File, Header, Query, Request, Response, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from .config import REPO_ROOT, Settings, ensure_python_paths
from .contracts import ContractValidationError
from .pdf_extractor import (
    PdfPayloadTooLargeError,
    PdfValidationError,
    extract_text_from_pdf_bytes,
    format_mb_label,
)
from .services import AIServiceState, ClientValidationError, ServiceUnavailableError

ensure_python_paths()

ModelType = Literal["svm", "traditional", "naive_bayes", "bilstm"]
DocumentType = Literal["resume", "job_description"]
ExperienceLevel = Literal["entry_level", "junior", "mid_level", "senior", "lead", "unknown"]


class NormalizeSkillsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    skills: list[Any] = Field(..., description="Raw UI display names, aliases, or skill objects")
    allow_fuzzy: bool = True
    allow_semantic: bool = True


class FlexibleSkillMatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    candidate_skills: list[Any]
    required_skills: list[Any]
    include_semantic_relations: bool = True


class JobMatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    resume_text: str | None = None
    candidate_skills: list[Any] | None = None
    category: str | None = None
    experience_level: ExperienceLevel | None = None
    location: str | None = None
    q: str | None = None
    limit: int = Field(default=10, ge=1, le=50)
    include_semantic_relations: bool = True
    predict_career: bool = True
    language: str = Field(default="en", min_length=2)


class InternalApiKeyError(PermissionError):
    """Raised when AI_SERVICE_API_KEY is configured and the request key is missing or invalid."""


def extract_request_api_key(
    *,
    x_api_key: str | None = None,
    x_ai_service_key: str | None = None,
    authorization: str | None = None,
) -> str | None:
    """Extract an internal service API key from supported request headers."""
    for candidate in (x_api_key, x_ai_service_key):
        if candidate and candidate.strip():
            return candidate.strip()
    if authorization:
        scheme, _, token = authorization.strip().partition(" ")
        if scheme.lower() == "bearer" and token.strip():
            return token.strip()
    return None


def verify_internal_api_key(
    expected_key: str | None,
    *,
    x_api_key: str | None = None,
    x_ai_service_key: str | None = None,
    authorization: str | None = None,
) -> None:
    """Validate optional internal API key using constant-time comparison."""
    if not expected_key:
        return
    provided = extract_request_api_key(
        x_api_key=x_api_key,
        x_ai_service_key=x_ai_service_key,
        authorization=authorization,
    )
    if not provided or not hmac.compare_digest(
        provided.encode("utf-8"),
        expected_key.encode("utf-8"),
    ):
        raise InternalApiKeyError("Invalid or missing internal AI service API key.")


def create_app(settings: Settings | None = None) -> FastAPI:
    """Application factory so tests can inject isolated settings cleanly."""
    app_settings = settings or Settings.from_env()

    @asynccontextmanager
    async def lifespan(fastapi_app: FastAPI):
        fastapi_app.state.ai = AIServiceState.initialize(app_settings)
        yield

    app = FastAPI(
        title=app_settings.api_title,
        version=app_settings.api_version,
        description=(
            "Unified Python AI Service exposing RoleSpring NLP skill extraction/matching, "
            "career-category prediction, and the curated job catalogue."
        ),
        lifespan=lifespan,
    )

    @app.exception_handler(ContractValidationError)
    async def handle_contract_error(_: Request, exc: ContractValidationError) -> JSONResponse:
        status_code = 500 if exc.is_server_error else 422
        return JSONResponse(
            status_code=status_code,
            content={
                "detail": str(exc),
                "error_code": "schema_validation_error",
                "schema": exc.schema_name,
                "location": exc.location,
            },
        )

    @app.exception_handler(ClientValidationError)
    async def handle_client_error(_: Request, exc: ClientValidationError) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content={"detail": str(exc), "error_code": "validation_error"},
        )

    @app.exception_handler(PdfValidationError)
    async def handle_pdf_validation_error(_: Request, exc: PdfValidationError) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content={"detail": str(exc), "error_code": exc.error_code},
        )

    @app.exception_handler(PdfPayloadTooLargeError)
    async def handle_pdf_too_large(_: Request, exc: PdfPayloadTooLargeError) -> JSONResponse:
        return JSONResponse(
            status_code=413,
            content={
                "detail": str(exc),
                "error_code": "pdf_too_large",
                "max_bytes": exc.max_bytes,
            },
        )

    @app.exception_handler(InternalApiKeyError)
    async def handle_unauthorized_error(_: Request, exc: InternalApiKeyError) -> JSONResponse:
        return JSONResponse(
            status_code=401,
            content={"detail": str(exc), "error_code": "unauthorized"},
        )

    @app.exception_handler(ServiceUnavailableError)
    async def handle_unavailable_error(_: Request, exc: ServiceUnavailableError) -> JSONResponse:
        return JSONResponse(
            status_code=503,
            content={"detail": str(exc), "error_code": "service_unavailable"},
        )

    @app.exception_handler(RequestValidationError)
    async def handle_request_validation(_: Request, exc: RequestValidationError) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content={"detail": exc.errors(), "error_code": "request_validation_error"},
        )

    def _get_state(request: Request) -> AIServiceState:
        state = getattr(request.app.state, "ai", None)
        if state is None:
            raise ServiceUnavailableError("AI service state has not been initialized.")
        return state

    def _require_internal_api_key(
        request: Request,
        x_api_key: str | None = Header(default=None, alias="X-API-Key"),
        x_ai_service_key: str | None = Header(default=None, alias="X-AI-Service-Key"),
        authorization: str | None = Header(default=None, alias="Authorization"),
    ) -> None:
        state = getattr(request.app.state, "ai", None)
        expected_key = state.settings.api_key if state is not None else app_settings.api_key
        verify_internal_api_key(
            expected_key,
            x_api_key=x_api_key,
            x_ai_service_key=x_ai_service_key,
            authorization=authorization,
        )

    protected_deps = [Depends(_require_internal_api_key)]

    @app.get("/health")
    def health(request: Request) -> dict[str, Any]:
        state = _get_state(request)
        all_ready = state.nlp_ready and state.career_ready and (state.catalog is not None)
        return {
            "status": "ok" if all_ready else "degraded",
            "service": "rolespring-ai-service",
            "version": app_settings.api_version,
            "nlp": {
                "ready": state.nlp_ready,
                "pipeline_version": state.nlp_pipeline_version,
                "taxonomy_skill_count": len(state.contracts.skill_ids),
                "tokenizer_backend": state.tokenizer_backend,
                "embedding_backend": state.embedding_backend,
                "error": state.nlp_error,
            },
            "career_models": {
                "ready": state.career_ready,
                "default_model_type": app_settings.default_career_model,
                **state.career_model_metadata,
                "caveat": (
                    "ux_ui_designer has 0 training records in jobs_clean.jsonl and cannot "
                    "be predicted reliably; scores are uncalibrated normalized_score values."
                ),
                "error": state.career_error,
            },
            "job_catalog": {
                "ready": state.catalog is not None,
                "source": (
                    app_settings.jobs_path.relative_to(REPO_ROOT).as_posix()
                    if app_settings.jobs_path.is_relative_to(REPO_ROOT)
                    else app_settings.jobs_path.name
                ),
                "record_count": len(state.catalog.jobs) if state.catalog else 0,
                "categories_present": state.catalog.category_counts if state.catalog else {},
                "error": state.catalog_error,
            },
        }

    @app.post("/resume/extract-pdf", dependencies=protected_deps)
    async def extract_resume_pdf(
        request: Request,
        file: UploadFile = File(...),
    ) -> dict[str, Any]:
        state = getattr(request.app.state, "ai", None)
        effective_settings = state.settings if state is not None else app_settings
        max_bytes = effective_settings.max_pdf_bytes

        try:
            raw_bytes = await file.read(max_bytes + 1)
        finally:
            await file.close()

        if len(raw_bytes) > max_bytes:
            raise PdfPayloadTooLargeError(
                f"PDF file exceeds the maximum allowed size of {format_mb_label(max_bytes)}.",
                max_bytes=max_bytes,
            )

        if state is not None:
            return state.extract_pdf_text(raw_bytes, filename=file.filename)

        return extract_text_from_pdf_bytes(
            raw_bytes,
            filename=file.filename,
            max_bytes=max_bytes,
            max_pages=effective_settings.max_pdf_pages,
        )

    @app.post("/nlp/extract-skills", dependencies=protected_deps)
    def nlp_extract_skills(
        request: Request,
        payload: dict[str, Any] = Body(...),
    ) -> dict[str, Any]:
        state = _get_state(request)
        return state.extract_skills(payload)

    @app.post("/nlp/normalize-skills", dependencies=protected_deps)
    def nlp_normalize_skills(
        request: Request,
        body: NormalizeSkillsRequest,
    ) -> dict[str, Any]:
        state = _get_state(request)
        return state.normalize_skill_list(
            body.skills,
            allow_fuzzy=body.allow_fuzzy,
            allow_semantic=body.allow_semantic,
        )

    @app.post("/nlp/match-skills", dependencies=protected_deps)
    def nlp_match_skills(
        request: Request,
        response: Response,
        body: FlexibleSkillMatchRequest,
        include_unmapped: bool = Query(
            default=False,
            description=(
                "When false (default), returns exact skill_match_output.schema.json body and "
                "passes unmapped terms via headers. When true, includes unmapped_* fields in JSON."
            ),
        ),
    ) -> dict[str, Any]:
        state = _get_state(request)
        result, unmapped_cand, unmapped_req = state.match_skills(
            candidate_skills=body.candidate_skills,
            required_skills=body.required_skills,
            include_semantic_relations=body.include_semantic_relations,
        )
        response.headers["X-Unmapped-Candidate-Skills"] = json.dumps(unmapped_cand)
        response.headers["X-Unmapped-Required-Skills"] = json.dumps(unmapped_req)
        if include_unmapped:
            return {
                **result,
                "unmapped_candidate_skills": unmapped_cand,
                "unmapped_required_skills": unmapped_req,
            }
        return result

    @app.post("/career/predict", dependencies=protected_deps)
    def career_predict(
        request: Request,
        payload: dict[str, Any] = Body(...),
        model_type: ModelType | None = Query(
            default=None,
            description="Optional override; defaults to 'svm' (tfidf_linear_svm).",
        ),
    ) -> dict[str, Any]:
        state = _get_state(request)
        return state.predict_career(payload, model_type=model_type)

    @app.get("/jobs", dependencies=protected_deps)
    def list_jobs(
        request: Request,
        category: str | None = Query(default=None),
        experience_level: ExperienceLevel | None = Query(default=None),
        skill: str | None = Query(default=None, description="Canonical skill_id or display name"),
        location: str | None = Query(default=None),
        q: str | None = Query(default=None),
        limit: int = Query(default=20, ge=1, le=100),
        offset: int = Query(default=0, ge=0),
    ) -> dict[str, Any]:
        state = _get_state(request)
        catalog = state.require_catalog()

        resolved_cat: str | None = None
        if category:
            resolved_cat = state.contracts.resolve_category_id(category)
            if resolved_cat is None:
                raise ClientValidationError(
                    f"Unknown career category '{category}'. Expected one of: {list(state.contracts.category_ids)}"
                )

        resolved_skill: str | None = None
        unmapped_skill_filter: str | None = None
        if skill and skill.strip():
            cand_ids, unmapped = state.resolve_skill_inputs([skill], field_name="skill")
            if cand_ids:
                resolved_skill = cand_ids[0]
            else:
                unmapped_skill_filter = unmapped[0] if unmapped else skill.strip()

        if unmapped_skill_filter is not None:
            # Skill is outside canonical taxonomy; fallback to text search in q/description
            effective_q = f"{q} {unmapped_skill_filter}".strip() if q else unmapped_skill_filter
            filtered = catalog.filter_jobs(
                category=resolved_cat,
                experience_level=experience_level,
                location=location,
                q=effective_q,
                contracts=state.contracts,
            )
        else:
            filtered = catalog.filter_jobs(
                category=resolved_cat,
                experience_level=experience_level,
                skill_id=resolved_skill,
                location=location,
                q=q,
                contracts=state.contracts,
            )

        page = filtered[offset : offset + limit]
        return {
            "total": len(filtered),
            "limit": limit,
            "offset": offset,
            "jobs": page,
            "categories": list(state.contracts.career_categories),
            "skill_labels": state.contracts.skill_canonical_names,
            "source": "ai_service/data_pipeline/outputs/jobs_clean.jsonl",
        }

    @app.post("/jobs/match", dependencies=protected_deps)
    def jobs_match(
        request: Request,
        body: JobMatchRequest,
    ) -> dict[str, Any]:
        state = _get_state(request)
        return state.match_jobs(
            resume_text=body.resume_text,
            candidate_skills=body.candidate_skills,
            category=body.category,
            experience_level=body.experience_level,
            location=body.location,
            q=body.q,
            limit=body.limit,
            include_semantic_relations=body.include_semantic_relations,
            predict_career=body.predict_career,
            language=body.language,
        )

    return app


app = create_app()

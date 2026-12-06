"""Service orchestration, startup initialization, and skill normalization adapters."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Sequence

from .catalog import JobCatalog
from .config import Settings, ensure_python_paths
from .contracts import SKILL_ID_PATTERN, SharedContracts, load_shared_contracts
from .pdf_extractor import extract_text_from_pdf_bytes


class ServiceUnavailableError(RuntimeError):
    """Raised when a required AI model or dataset resource is unavailable."""


class ClientValidationError(ValueError):
    """Raised when request input fails domain validation."""


def compute_job_ranking_score(
    *,
    required_skills: Sequence[str],
    skill_match: dict[str, Any],
    soft_skill_ids: frozenset[str],
) -> tuple[float, dict[str, Any]]:
    """Compute a personalized job ranking score (0..100) separate from match_percentage.

    Preserves ``skill_match['match_percentage']`` as the raw required-skill coverage
    metric while preventing generic soft-skill-only postings (e.g. ['communication'])
    from dominating technical matches solely because 1/1 == 100%, without penalizing
    legitimate entry-level technical jobs that list few required skills.
    """
    required_count = len(required_skills)
    matched_count = len(skill_match["matched_skills"])
    missing_count = len(skill_match["missing_skills"])
    related_skills = skill_match["related_skills"]
    related_count = len(related_skills)
    match_percentage = float(skill_match["match_percentage"])
    soft_skill_only = required_count > 0 and all(
        sid in soft_skill_ids for sid in required_skills
    )

    factors: dict[str, Any] = {
        "match_percentage": match_percentage,
        "matched_skill_count": matched_count,
        "missing_skill_count": missing_count,
        "required_skill_count": required_count,
        "related_skill_count": related_count,
        "soft_skill_only": soft_skill_only,
    }

    if required_count == 0:
        return 0.0, factors

    if matched_count == 0:
        if related_count > 0:
            best_similarity = max(
                float(rel["similarity_score"]) for rel in related_skills
            )
            semantic_score = (
                best_similarity * 12.0
                + min(related_count, 3) * 1.0
                - min(missing_count, 8) * 0.25
            )
            return round(max(1.0, min(15.0, semantic_score)), 2), factors
        return 0.0, factors

    coverage_component = 0.55 * match_percentage
    breadth_component = 35.0 * (1.0 - (0.60 ** matched_count))
    gap_penalty = min(missing_count, 8) * 2.0
    related_bonus = min(related_count, 3) * 1.5
    technical_bonus = 0.0 if soft_skill_only else 10.0

    raw_score = max(
        0.0,
        coverage_component
        + breadth_component
        - gap_penalty
        + related_bonus
        + technical_bonus,
    )
    if soft_skill_only:
        raw_score *= 0.45

    return round(min(100.0, raw_score), 2), factors


@dataclass
class AIServiceState:
    """Holds cached models, NLP runtime, shared contracts, and curated job catalogue."""

    settings: Settings
    contracts: SharedContracts
    nlp_ready: bool = False
    nlp_pipeline_version: str | None = None
    tokenizer_backend: str | None = None
    embedding_backend: str | None = None
    nlp_error: str | None = None

    predictor: Any = None
    career_ready: bool = False
    career_model_metadata: dict[str, Any] = field(default_factory=dict)
    career_error: str | None = None

    catalog: JobCatalog | None = None
    catalog_error: str | None = None

    # Bound module callables populated during startup
    _extract_skills: Any = None
    _extract_resume_skills: Any = None
    _normalize_skills: Any = None
    _normalize_skill: Any = None
    _match_skills_from_payload: Any = None

    @classmethod
    def initialize(cls, settings: Settings | None = None) -> "AIServiceState":
        ensure_python_paths()
        cfg = settings or Settings.from_env()
        contracts = load_shared_contracts(cfg.shared_dir)
        state = cls(settings=cfg, contracts=contracts)

        state._init_nlp()
        state._init_career_models()
        state._init_catalog()
        return state

    def _init_nlp(self) -> None:
        try:
            from ai_service.nlp_engine import (
                PIPELINE_VERSION,
                extract_resume_skills,
                extract_skills,
                load_taxonomy,
                match_skills_from_payload,
                normalize_skill,
                normalize_skills,
            )
            from ai_service.nlp_engine.extractor.embeddings import (
                get_active_embedding_backend,
                get_taxonomy_embeddings,
            )
            from ai_service.nlp_engine.extractor.spacy_pipeline import (
                get_active_spacy_model_name,
            )

            taxonomy = load_taxonomy(self.settings.shared_dir / "skills_taxonomy.json")
            self.tokenizer_backend = get_active_spacy_model_name()
            if self.settings.warm_embeddings_on_startup:
                self.embedding_backend = get_active_embedding_backend()
                get_taxonomy_embeddings(taxonomy)
            else:
                self.embedding_backend = "lazy_unwarmed"

            self.nlp_pipeline_version = PIPELINE_VERSION
            self._extract_skills = extract_skills
            self._extract_resume_skills = extract_resume_skills
            self._normalize_skills = normalize_skills
            self._normalize_skill = normalize_skill
            self._match_skills_from_payload = match_skills_from_payload
            self.nlp_ready = True
        except Exception as exc:  # pragma: no cover - defensive startup guard
            self.nlp_ready = False
            self.nlp_error = f"{type(exc).__name__}: {exc}"

    def _init_career_models(self) -> None:
        try:
            from career_models.inference.predict import CareerPredictor

            predictor = CareerPredictor(artifacts_dir=self.settings.artifacts_dir)
            # Pre-load and cache the default model (SVM) at startup.
            warmup = predictor.predict(
                {
                    "text": "Software engineer building Python backend APIs.",
                    "language": "en",
                    "top_k": 1,
                },
                model_type=self.settings.default_career_model,
            )
            self.contracts.validate(warmup, "prediction_output.schema.json", is_server_error=True)

            metadata = self._read_model_metadata(
                self.settings.artifacts_dir, self.settings.default_career_model
            )
            self.predictor = predictor
            self.career_model_metadata = {
                "model_type": self.settings.default_career_model,
                "model_name": warmup["model_name"],
                "model_version": warmup["model_version"],
                "score_type": warmup["score_type"],
                "trained_categories": metadata.get("trained_categories", []),
                "missing_categories": metadata.get("missing_categories", []),
            }
            self.career_ready = True
        except Exception as exc:
            self.career_ready = False
            self.career_error = f"{type(exc).__name__}: {exc}"

    @staticmethod
    def _read_model_metadata(artifacts_dir: Path, model_type: str) -> dict[str, Any]:
        filename_map = {
            "traditional": "traditional_metadata.json",
            "naive_bayes": "naive_bayes_metadata.json",
            "svm": "svm_metadata.json",
            "bilstm": "bilstm_config.json",
        }
        meta_file = artifacts_dir / filename_map.get(model_type, "")
        if meta_file.is_file():
            return json.loads(meta_file.read_text(encoding="utf-8"))
        return {}

    def _init_catalog(self) -> None:
        try:
            self.catalog = JobCatalog.load(self.settings.jobs_path, self.contracts)
            self.catalog_error = None
        except Exception as exc:
            self.catalog = None
            self.catalog_error = f"{type(exc).__name__}: {exc}"

    def require_nlp(self) -> None:
        if not self.nlp_ready:
            raise ServiceUnavailableError(
                f"NLP engine is unavailable: {self.nlp_error or 'not initialized'}"
            )

    def require_career_predictor(self) -> None:
        if not self.career_ready or self.predictor is None:
            raise ServiceUnavailableError(
                f"Career prediction model is unavailable: {self.career_error or 'not initialized'}"
            )

    def require_catalog(self) -> JobCatalog:
        if self.catalog is None:
            raise ServiceUnavailableError(
                f"Job catalogue is unavailable: {self.catalog_error or 'not loaded'}"
            )
        return self.catalog

    def extract_skills(self, payload: dict[str, Any]) -> dict[str, Any]:
        self.require_nlp()
        self.contracts.validate(payload, "nlp_input.schema.json")
        if not payload["document_id"].strip():
            raise ClientValidationError("Input 'document_id' must not be empty or whitespace-only.")
        if not payload["text"].strip():
            raise ClientValidationError("Input 'text' must not be empty or whitespace-only.")

        result = self._extract_skills(payload)
        self.contracts.validate(result, "nlp_output.schema.json", is_server_error=True)
        return result

    def extract_pdf_text(
        self,
        raw_bytes: bytes,
        *,
        filename: str | None = None,
    ) -> dict[str, Any]:
        """Validate uploaded PDF bytes in memory and return extracted resume text."""
        return extract_text_from_pdf_bytes(
            raw_bytes,
            filename=filename,
            max_bytes=self.settings.max_pdf_bytes,
            max_pages=self.settings.max_pdf_pages,
        )

    def normalize_skill_list(
        self,
        raw_skills: Sequence[Any],
        *,
        allow_fuzzy: bool = True,
        allow_semantic: bool = True,
    ) -> dict[str, Any]:
        self.require_nlp()
        if isinstance(raw_skills, (str, bytes)) or not isinstance(raw_skills, Sequence):
            raise ClientValidationError("'skills' must be a list of skill strings or skill objects.")

        cleaned_inputs: list[str] = []
        for idx, item in enumerate(raw_skills):
            text_val = self._coerce_skill_item_to_string(item, idx=idx)
            if text_val:
                cleaned_inputs.append(text_val)

        if not cleaned_inputs:
            return {
                "normalized_skills": [],
                "canonical_skill_ids": [],
                "unmapped_terms": [],
            }

        return self._normalize_skills(
            cleaned_inputs,
            allow_fuzzy=allow_fuzzy,
            allow_semantic=allow_semantic,
        )

    def resolve_skill_inputs(
        self,
        raw_items: Sequence[Any],
        *,
        field_name: str = "skills",
        allow_fuzzy: bool = True,
        allow_semantic: bool = True,
    ) -> tuple[list[str], list[str]]:
        """Project extracted skill dicts / UI labels / canonical IDs into unique canonical IDs + unmapped terms."""
        self.require_nlp()
        if isinstance(raw_items, (str, bytes)) or not isinstance(raw_items, Sequence):
            raise ClientValidationError(
                f"'{field_name}' must be an array of skill IDs, skill labels, or extracted skill objects."
            )

        canonical_ids: list[str] = []
        seen_ids: set[str] = set()
        to_normalize: list[str] = []

        for idx, item in enumerate(raw_items):
            raw_str = self._coerce_skill_item_to_string(item, idx=idx, field_name=field_name)
            if not raw_str:
                continue
            if SKILL_ID_PATTERN.match(raw_str) and raw_str in self.contracts.skill_ids:
                if raw_str not in seen_ids:
                    seen_ids.add(raw_str)
                    canonical_ids.append(raw_str)
            else:
                to_normalize.append(raw_str)

        unmapped_terms: list[str] = []
        seen_unmapped: set[str] = set()

        if to_normalize:
            norm_res = self._normalize_skills(
                to_normalize,
                allow_fuzzy=allow_fuzzy,
                allow_semantic=allow_semantic,
            )
            for sid in norm_res["canonical_skill_ids"]:
                if sid not in seen_ids:
                    seen_ids.add(sid)
                    canonical_ids.append(sid)
            for term in norm_res["unmapped_terms"]:
                key = term.strip().lower()
                if key and key not in seen_unmapped:
                    seen_unmapped.add(key)
                    unmapped_terms.append(term)

        return canonical_ids, unmapped_terms

    @staticmethod
    def _coerce_skill_item_to_string(
        item: Any, *, idx: int, field_name: str = "skills"
    ) -> str:
        if isinstance(item, str):
            return item.strip()
        if isinstance(item, dict):
            skill_id = item.get("skill_id")
            if isinstance(skill_id, str) and skill_id.strip():
                return skill_id.strip()
            canonical = item.get("canonical_name")
            if isinstance(canonical, str) and canonical.strip():
                return canonical.strip()
            matched_text = item.get("matched_text")
            if isinstance(matched_text, str) and matched_text.strip():
                return matched_text.strip()
            raise ClientValidationError(
                f"'{field_name}[{idx}]' object must include a non-empty 'skill_id' or 'canonical_name'."
            )
        raise ClientValidationError(
            f"'{field_name}[{idx}]' must be a string or extracted skill object, got {type(item).__name__}."
        )

    def match_skills(
        self,
        *,
        candidate_skills: Sequence[Any],
        required_skills: Sequence[Any],
        include_semantic_relations: bool = True,
    ) -> tuple[dict[str, Any], list[str], list[str]]:
        self.require_nlp()
        cand_ids, unmapped_cand = self.resolve_skill_inputs(
            candidate_skills, field_name="candidate_skills"
        )
        req_ids, unmapped_req = self.resolve_skill_inputs(
            required_skills, field_name="required_skills"
        )

        payload = {
            "candidate_skills": cand_ids,
            "required_skills": req_ids,
            "include_semantic_relations": include_semantic_relations,
        }
        self.contracts.validate(payload, "skill_match_input.schema.json")
        result = self._match_skills_from_payload(payload)
        self.contracts.validate(result, "skill_match_output.schema.json", is_server_error=True)
        return result, unmapped_cand, unmapped_req

    def predict_career(
        self,
        payload: dict[str, Any],
        *,
        model_type: str | None = None,
    ) -> dict[str, Any]:
        self.require_career_predictor()
        self.contracts.validate(payload, "prediction_input.schema.json")
        if not payload["text"].strip():
            raise ClientValidationError("Input 'text' must not be empty or whitespace-only.")

        selected_model = model_type or self.settings.default_career_model
        try:
            result = self.predictor.predict(payload, model_type=selected_model)
        except ValueError as exc:
            raise ClientValidationError(str(exc)) from exc
        except FileNotFoundError as exc:
            raise ServiceUnavailableError(str(exc)) from exc

        self.contracts.validate(result, "prediction_output.schema.json", is_server_error=True)
        return result

    def match_jobs(
        self,
        *,
        resume_text: str | None = None,
        candidate_skills: Sequence[Any] | None = None,
        category: str | None = None,
        experience_level: str | None = None,
        location: str | None = None,
        q: str | None = None,
        limit: int = 10,
        include_semantic_relations: bool = True,
        predict_career: bool = True,
        language: str = "en",
    ) -> dict[str, Any]:
        self.require_nlp()
        catalog = self.require_catalog()

        has_resume = isinstance(resume_text, str) and bool(resume_text.strip())
        has_skills = candidate_skills is not None
        if not has_resume and not has_skills:
            raise ClientValidationError(
                "Provide at least one of non-empty 'resume_text' or 'candidate_skills'."
            )

        extracted_skills: list[dict[str, Any]] = []
        merged_ids: list[str] = []
        seen_ids: set[str] = set()
        unmapped_skills: list[str] = []
        seen_unmapped: set[str] = set()
        career_prediction: dict[str, Any] | None = None

        if has_resume:
            nlp_payload = {
                "document_id": "job_match_resume",
                "document_type": "resume",
                "language": language,
                "text": resume_text.strip(),
            }
            nlp_out = self.extract_skills(nlp_payload)
            extracted_skills = nlp_out["extracted_skills"]
            for item in extracted_skills:
                sid = item["skill_id"]
                if sid not in seen_ids:
                    seen_ids.add(sid)
                    merged_ids.append(sid)
            for term in nlp_out["unmapped_terms"]:
                key = term.strip().lower()
                if key and key not in seen_unmapped:
                    seen_unmapped.add(key)
                    unmapped_skills.append(term)

            if predict_career and language == "en" and self.career_ready:
                pred_payload = {
                    "text": resume_text.strip(),
                    "language": "en",
                    "top_k": 3,
                }
                career_prediction = self.predict_career(pred_payload)

        if has_skills:
            explicit_ids, explicit_unmapped = self.resolve_skill_inputs(
                candidate_skills or [], field_name="candidate_skills"
            )
            for sid in explicit_ids:
                if sid not in seen_ids:
                    seen_ids.add(sid)
                    merged_ids.append(sid)
            for term in explicit_unmapped:
                key = term.strip().lower()
                if key and key not in seen_unmapped:
                    seen_unmapped.add(key)
                    unmapped_skills.append(term)

        resolved_category: str | None = None
        if category:
            resolved_category = self.contracts.resolve_category_id(category)
            if resolved_category is None:
                raise ClientValidationError(
                    f"Unknown career category '{category}'. Expected one of: {list(self.contracts.category_ids)}"
                )

        filtered_jobs = catalog.filter_jobs(
            category=resolved_category,
            experience_level=experience_level,
            location=location,
            q=q,
            contracts=self.contracts,
        )

        top_predicted_cat = (
            career_prediction["predictions"][0]["career_category_id"]
            if career_prediction and career_prediction.get("predictions")
            else None
        )
        soft_skill_ids = frozenset(
            item["skill_id"]
            for item in self.contracts.taxonomy_skills
            if item.get("category") == "soft_skill"
        )

        scored: list[dict[str, Any]] = []
        for job in filtered_jobs:
            match_input = {
                "candidate_skills": merged_ids,
                "required_skills": job["required_skills"],
                "include_semantic_relations": include_semantic_relations,
            }
            self.contracts.validate(match_input, "skill_match_input.schema.json")
            skill_match = self._match_skills_from_payload(match_input)
            self.contracts.validate(skill_match, "skill_match_output.schema.json", is_server_error=True)

            cat_aligned = bool(
                top_predicted_cat and job["career_category_id"] == top_predicted_cat
            )
            ranking_score, ranking_factors = compute_job_ranking_score(
                required_skills=job["required_skills"],
                skill_match=skill_match,
                soft_skill_ids=soft_skill_ids,
            )
            scored.append(
                {
                    "job": job,
                    "skill_match": skill_match,
                    "category_matches_prediction": cat_aligned,
                    "ranking_score": ranking_score,
                    "ranking_factors": ranking_factors,
                }
            )

        scored.sort(
            key=lambda item: (
                -item["ranking_score"],
                -item["skill_match"]["match_percentage"],
                -len(item["skill_match"]["matched_skills"]),
                -len(item["skill_match"]["related_skills"]),
                0 if item["category_matches_prediction"] else 1,
                1 if len(item["job"]["required_skills"]) == 0 else 0,
                len(item["skill_match"]["missing_skills"]),
                item["job"]["job_id"],
            )
        )

        return {
            "candidate_profile": {
                "canonical_skill_ids": merged_ids,
                "unmapped_skills": unmapped_skills,
                "extracted_skills": extracted_skills,
                "career_prediction": career_prediction,
            },
            "ranking_method": "composite_skill_ranking_v1",
            "total_candidates_evaluated": len(filtered_jobs),
            "matches": scored[:limit],
        }

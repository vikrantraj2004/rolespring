"""Schema contract loader with embedded fallbacks when ../shared/ is absent."""

import json
from functools import lru_cache

from .config import CATEGORY_IDS, SHARED_DIR


_EXPERIENCE_LEVELS = [
    "entry_level",
    "junior",
    "mid_level",
    "senior",
    "lead",
    "unknown",
]

_FALLBACK_SCHEMAS: dict[str, dict] = {
    "job_record.schema.json": {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "title": "JobRecord",
        "type": "object",
        "required": [
            "job_id",
            "source",
            "title",
            "description",
            "career_category_id",
            "required_skills",
            "experience_level",
            "language",
            "collected_at",
        ],
        "properties": {
            "job_id": {"type": "string", "minLength": 1},
            "source": {"type": "string", "minLength": 1},
            "original_job_id": {"type": ["string", "null"]},
            "title": {"type": "string", "minLength": 1},
            "description": {"type": "string", "minLength": 1},
            "career_category_id": {"type": "string", "enum": list(CATEGORY_IDS)},
            "required_skills": {
                "type": "array",
                "items": {"type": "string", "minLength": 1},
            },
            "experience_level": {"type": "string", "enum": _EXPERIENCE_LEVELS},
            "language": {"type": "string", "minLength": 2},
            "collected_at": {"type": "string", "pattern": r"^\d{4}-\d{2}-\d{2}$"},
            "source_url": {"type": ["string", "null"]},
            "company": {"type": ["string", "null"]},
            "location": {"type": ["string", "null"]},
            "employment_type": {"type": ["string", "null"]},
            "salary_min": {"type": ["number", "null"]},
            "salary_max": {"type": ["number", "null"]},
            "salary_currency": {"type": ["string", "null"]},
        },
        "additionalProperties": False,
    },
    "prediction_input.schema.json": {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "title": "PredictionInput",
        "type": "object",
        "required": ["text"],
        "properties": {
            "text": {"type": "string", "minLength": 1},
            "language": {"type": "string", "minLength": 2},
            "top_k": {"type": "integer", "minimum": 1, "maximum": len(CATEGORY_IDS)},
        },
        "additionalProperties": False,
    },
    "prediction_output.schema.json": {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "title": "PredictionOutput",
        "type": "object",
        "required": ["predictions", "model_name", "model_version", "score_type"],
        "properties": {
            "predictions": {
                "type": "array",
                "minItems": 1,
                "maxItems": len(CATEGORY_IDS),
                "items": {
                    "type": "object",
                    "required": ["career_category_id", "score"],
                    "properties": {
                        "career_category_id": {
                            "type": "string",
                            "enum": list(CATEGORY_IDS),
                        },
                        "score": {"type": "number", "minimum": 0.0, "maximum": 1.0},
                    },
                    "additionalProperties": False,
                },
            },
            "model_name": {"type": "string", "minLength": 1},
            "model_version": {"type": "string", "minLength": 1},
            "score_type": {
                "type": "string",
                "enum": ["normalized_score", "calibrated_probability"],
            },
        },
        "additionalProperties": False,
    },
}


@lru_cache(maxsize=8)
def load_schema(filename: str) -> dict:
    """Load a shared JSON schema from ../shared/ or the embedded fallback."""
    shared_path = SHARED_DIR / filename
    if shared_path.is_file():
        with shared_path.open("r", encoding="utf-8") as handle:
            return json.load(handle)

    if filename in _FALLBACK_SCHEMAS:
        return _FALLBACK_SCHEMAS[filename]

    raise FileNotFoundError(f"Schema contract not found: {filename}")


def schema_source(filename: str) -> str:
    """Describe whether filename is loaded from ../shared/ or embedded fallback."""
    shared_path = SHARED_DIR / filename
    if shared_path.is_file():
        return str(shared_path)
    if filename in _FALLBACK_SCHEMAS:
        return f"fallback:{filename}"
    raise FileNotFoundError(f"Schema contract not found: {filename}")

"""Authoritative shared JSON schema and reference contract loaders."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator, FormatChecker

from .config import SHARED_DIR

SKILL_ID_PATTERN = re.compile(r"^[a-z][a-z0-9_]*$")

SCHEMA_FILES: tuple[str, ...] = (
    "job_record.schema.json",
    "nlp_input.schema.json",
    "nlp_output.schema.json",
    "skill_match_input.schema.json",
    "skill_match_output.schema.json",
    "prediction_input.schema.json",
    "prediction_output.schema.json",
)


class ContractValidationError(ValueError):
    """Raised when a payload violates an authoritative ai_service/shared schema."""

    def __init__(self, schema_name: str, location: str, detail: str, *, is_server_error: bool = False) -> None:
        super().__init__(f"Payload failed '{schema_name}' validation at {location}: {detail}")
        self.schema_name = schema_name
        self.location = location
        self.detail = detail
        self.is_server_error = is_server_error


@dataclass(frozen=True)
class SharedContracts:
    """Loaded authoritative schemas and taxonomies from ai_service/shared/."""

    shared_dir: Path
    validators: dict[str, Draft202012Validator]
    career_categories: tuple[dict[str, str], ...]
    category_ids: tuple[str, ...]
    category_display_names: dict[str, str]
    taxonomy_skills: tuple[dict[str, Any], ...]
    skill_ids: frozenset[str]
    skill_canonical_names: dict[str, str]

    def validate(self, payload: Any, schema_filename: str, *, is_server_error: bool = False) -> None:
        if schema_filename not in self.validators:
            raise KeyError(f"Unknown shared schema '{schema_filename}'")
        validator = self.validators[schema_filename]
        errors = sorted(validator.iter_errors(payload), key=lambda err: list(err.path))
        if errors:
            first = errors[0]
            location = ".".join(str(part) for part in first.path) or "<root>"
            raise ContractValidationError(
                schema_name=schema_filename,
                location=location,
                detail=first.message,
                is_server_error=is_server_error,
            )

    def resolve_category_id(self, raw_role_or_id: str) -> str | None:
        """Map a career_category_id or display name (e.g. 'AI / ML Engineer') to canonical ID."""
        cleaned = " ".join(raw_role_or_id.strip().lower().split())
        if cleaned in self.category_display_names:
            return cleaned
        normalized_compact = cleaned.replace(" / ", "/").replace("_", " ")
        for cat_id, display_name in self.category_display_names.items():
            if display_name.lower() == cleaned or display_name.lower() == normalized_compact:
                return cat_id
            if cat_id.replace("_", " ") == normalized_compact:
                return cat_id
        return None


def load_shared_contracts(shared_dir: Path = SHARED_DIR) -> SharedContracts:
    """Load and compile Draft 2020-12 validators for all authoritative shared contracts."""
    if not shared_dir.is_dir():
        raise FileNotFoundError(f"Authoritative shared contracts directory not found: {shared_dir}")

    validators: dict[str, Draft202012Validator] = {}
    for filename in SCHEMA_FILES:
        schema_path = shared_dir / filename
        if not schema_path.is_file():
            raise FileNotFoundError(f"Required shared schema file not found: {schema_path}")
        schema = json.loads(schema_path.read_text(encoding="utf-8"))
        Draft202012Validator.check_schema(schema)
        validators[filename] = Draft202012Validator(schema, format_checker=FormatChecker())

    categories_doc = json.loads((shared_dir / "career_categories.json").read_text(encoding="utf-8"))
    categories = tuple(categories_doc["categories"])
    category_ids = tuple(item["career_category_id"] for item in categories)
    category_display_names = {
        item["career_category_id"]: item["display_name"] for item in categories
    }

    taxonomy_doc = json.loads((shared_dir / "skills_taxonomy.json").read_text(encoding="utf-8"))
    taxonomy_skills = tuple(taxonomy_doc["skills"])
    skill_ids = frozenset(item["skill_id"] for item in taxonomy_skills)
    skill_canonical_names = {
        item["skill_id"]: item["canonical_name"] for item in taxonomy_skills
    }

    return SharedContracts(
        shared_dir=shared_dir,
        validators=validators,
        career_categories=categories,
        category_ids=category_ids,
        category_display_names=category_display_names,
        taxonomy_skills=taxonomy_skills,
        skill_ids=skill_ids,
        skill_canonical_names=skill_canonical_names,
    )

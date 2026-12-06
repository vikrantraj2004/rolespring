"""Shared JSON Schema loading and validation utilities using jsonschema."""

from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator

from .config import SCHEMA_PATHS
from .exceptions import InputValidationError, SchemaValidationError

SKILL_ID_PATTERN = re.compile(r"^[a-z][a-z0-9_]*$")


@lru_cache(maxsize=8)
def load_schema(schema_name: str) -> dict[str, Any]:
    """Load a shared JSON Schema by logical name from ai_service/shared/."""
    if schema_name not in SCHEMA_PATHS:
        raise SchemaValidationError(
            f"Unknown schema name '{schema_name}'. Expected one of: {sorted(SCHEMA_PATHS)}"
        )
    schema_path: Path = SCHEMA_PATHS[schema_name]
    if not schema_path.exists():
        raise SchemaValidationError(f"Shared schema file not found: {schema_path}")
    with schema_path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


@lru_cache(maxsize=8)
def _get_validator(schema_name: str) -> Draft202012Validator:
    schema = load_schema(schema_name)
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema)


def validate_payload(
    payload: Any,
    schema_name: str,
    *,
    is_input: bool = False,
) -> None:
    """Validate a payload against a shared Draft 2020-12 JSON Schema.

    Args:
        payload: The Python object to validate.
        schema_name: Logical name in ``SCHEMA_PATHS`` (e.g. ``'nlp_output'``).
        is_input: When True, raises ``InputValidationError`` (also a ``ValueError``)
            for invalid caller input; otherwise raises ``SchemaValidationError``.
    """
    validator = _get_validator(schema_name)
    errors = sorted(validator.iter_errors(payload), key=lambda e: list(e.path))
    if errors:
        first = errors[0]
        location = ".".join(str(p) for p in first.path) or "<root>"
        message = (
            f"Payload failed '{schema_name}' schema validation at {location}: "
            f"{first.message}"
        )
        if is_input:
            raise InputValidationError(message)
        raise SchemaValidationError(message)

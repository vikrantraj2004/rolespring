"""Loading and enforcing the read-only shared contracts in ai_service/shared/."""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator, FormatChecker

PIPELINE_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SHARED_DIR = PIPELINE_ROOT.parent / "shared"


def load_json(path: str | Path) -> Any:
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


@dataclass(frozen=True)
class Contracts:
    taxonomy: dict[str, dict]            # skill_id -> taxonomy entry
    category_ids: tuple[str, ...]
    category_names: dict[str, str]
    job_schema: dict
    validator: Draft202012Validator

    def validate_job_record(self, record: dict) -> list[str]:
        """Return a list of human-readable problems; empty list means valid.

        Checks the JSON Schema plus the semantic rules the schema cannot express
        (skill IDs must exist in skills_taxonomy.json)."""
        problems = [
            f"{'/'.join(map(str, e.path)) or '<root>'}: {e.message}"
            for e in sorted(self.validator.iter_errors(record), key=lambda e: list(e.path))
        ]
        if isinstance(record, dict):
            for sid in record.get("required_skills", []) or []:
                if sid not in self.taxonomy:
                    problems.append(f"required_skills: '{sid}' is not in skills_taxonomy.json")
            cat = record.get("career_category_id")
            if cat is not None and cat not in self.category_ids:
                problems.append(f"career_category_id: '{cat}' is not in career_categories.json")
        return problems

    def consistency_problems(self) -> list[str]:
        """Detect disagreement between contract files (reported, never 'fixed')."""
        problems = []
        enum = set(self.job_schema["properties"]["career_category_id"]["enum"])
        if enum != set(self.category_ids):
            problems.append("job_record.schema.json category enum differs from career_categories.json")
        return problems


def load_contracts(shared_dir: str | Path = DEFAULT_SHARED_DIR) -> Contracts:
    shared = Path(shared_dir)
    taxonomy_doc = load_json(shared / "skills_taxonomy.json")
    categories_doc = load_json(shared / "career_categories.json")
    schema = load_json(shared / "job_record.schema.json")
    return Contracts(
        taxonomy={s["skill_id"]: s for s in taxonomy_doc["skills"]},
        category_ids=tuple(c["career_category_id"] for c in categories_doc["categories"]),
        category_names={c["career_category_id"]: c["display_name"] for c in categories_doc["categories"]},
        job_schema=schema,
        validator=Draft202012Validator(schema, format_checker=FormatChecker()),
    )

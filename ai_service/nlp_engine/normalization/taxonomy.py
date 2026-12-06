"""Read-only loader and index for ai_service/shared/skills_taxonomy.json."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

from ..config import TAXONOMY_PATH
from ..exceptions import TaxonomyError
from ..schemas import SKILL_ID_PATTERN

_WHITESPACE_RE = re.compile(r"\s+")


def normalize_surface(text: str) -> str:
    """Lowercase and collapse consecutive whitespace for deterministic surface matching."""
    return _WHITESPACE_RE.sub(" ", text.strip().lower())


@dataclass(frozen=True)
class SkillEntry:
    """Immutable representation of a single canonical skill from skills_taxonomy.json."""

    skill_id: str
    canonical_name: str
    aliases: tuple[str, ...]
    category: str

    def all_surface_forms(self) -> tuple[str, ...]:
        """Return canonical_name followed by all aliases (deduplicated, preserving order)."""
        seen: set[str] = set()
        forms: list[str] = []
        for form in (self.canonical_name, *self.aliases):
            norm = normalize_surface(form)
            if norm and norm not in seen:
                seen.add(norm)
                forms.append(form)
        return tuple(forms)

    def embedding_text(self) -> str:
        """Build embedding text strictly from canonical_name and aliases (no invented relations)."""
        if self.aliases:
            return f"{self.canonical_name} ({', '.join(self.aliases)})"
        return self.canonical_name

    def concept_tokens(self, generic_words: frozenset[str] = frozenset()) -> tuple[str, ...]:
        """Derive normalized concept tokens from canonical_name + aliases, excluding generic words."""
        tokens: list[str] = []
        seen: set[str] = set()
        for form in (self.canonical_name, *self.aliases):
            for raw_tok in re.findall(r"[a-z0-9.+#]+", form.lower()):
                tok = raw_tok.strip(".")
                if len(tok) >= 2 and tok not in generic_words and tok not in seen:
                    seen.add(tok)
                    tokens.append(tok)
        return tuple(tokens)


class SkillTaxonomy:
    """In-memory, read-only index over skills_taxonomy.json."""

    def __init__(self, entries: tuple[SkillEntry, ...], schema_version: str) -> None:
        self.entries: tuple[SkillEntry, ...] = entries
        self.schema_version: str = schema_version
        self.by_id: dict[str, SkillEntry] = {entry.skill_id: entry for entry in entries}

        # Lookup maps keyed by normalized surface string
        self.exact_map: dict[str, SkillEntry] = {}
        self.alias_map: dict[str, SkillEntry] = {}
        # Precomputed surface tuples for fast fuzzy scanning: (target_norm, length, word_count, entry)
        self.fuzzy_targets: tuple[tuple[str, int, int, SkillEntry], ...] = ()

        fuzzy_list: list[tuple[str, int, int, SkillEntry]] = []
        for entry in entries:
            canon_norm = normalize_surface(entry.canonical_name)
            self.exact_map[canon_norm] = entry

            # Also allow exact skill_id token or underscore-spaced form if distinct
            id_spaced = normalize_surface(entry.skill_id.replace("_", " "))
            if id_spaced != canon_norm and id_spaced not in self.exact_map:
                self.alias_map[id_spaced] = entry

            for alias in entry.aliases:
                alias_norm = normalize_surface(alias)
                if alias_norm and alias_norm not in self.exact_map:
                    self.alias_map[alias_norm] = entry

            for surface in entry.all_surface_forms():
                surf_norm = normalize_surface(surface)
                fuzzy_list.append((surf_norm, len(surf_norm), len(surf_norm.split()), entry))

        self.fuzzy_targets = tuple(fuzzy_list)

    @property
    def skill_ids(self) -> tuple[str, ...]:
        return tuple(entry.skill_id for entry in self.entries)

    def get(self, skill_id: str) -> SkillEntry | None:
        return self.by_id.get(skill_id)

    def contains_id(self, skill_id: str) -> bool:
        return skill_id in self.by_id


@lru_cache(maxsize=4)
def load_taxonomy(taxonomy_path: Path | str | None = None) -> SkillTaxonomy:
    """Load and validate the shared skills taxonomy from disk (cached)."""
    path = Path(taxonomy_path) if taxonomy_path is not None else TAXONOMY_PATH
    if not path.exists():
        raise TaxonomyError(f"Skills taxonomy file not found: {path}")

    try:
        with path.open("r", encoding="utf-8") as fh:
            data: dict[str, Any] = json.load(fh)
    except (OSError, json.JSONDecodeError) as exc:
        raise TaxonomyError(f"Failed to parse skills taxonomy at {path}: {exc}") from exc

    raw_skills = data.get("skills")
    if not isinstance(raw_skills, list) or not raw_skills:
        raise TaxonomyError("skills_taxonomy.json must contain a non-empty 'skills' list.")

    entries: list[SkillEntry] = []
    seen_ids: set[str] = set()
    for item in raw_skills:
        if not isinstance(item, dict):
            raise TaxonomyError("Each skill entry in skills_taxonomy.json must be an object.")
        skill_id = item.get("skill_id")
        canonical_name = item.get("canonical_name")
        aliases = item.get("aliases", [])
        category = item.get("category", "general")

        if not isinstance(skill_id, str) or not SKILL_ID_PATTERN.match(skill_id):
            raise TaxonomyError(f"Invalid skill_id in taxonomy: {skill_id!r}")
        if skill_id in seen_ids:
            raise TaxonomyError(f"Duplicate skill_id in taxonomy: {skill_id!r}")
        if not isinstance(canonical_name, str) or not canonical_name.strip():
            raise TaxonomyError(f"Invalid canonical_name for {skill_id!r}")
        if not isinstance(aliases, list) or not all(isinstance(a, str) for a in aliases):
            raise TaxonomyError(f"Invalid aliases list for {skill_id!r}")
        if not isinstance(category, str) or not category.strip():
            raise TaxonomyError(f"Invalid category for {skill_id!r}")

        seen_ids.add(skill_id)
        entries.append(
            SkillEntry(
                skill_id=skill_id,
                canonical_name=canonical_name.strip(),
                aliases=tuple(a.strip() for a in aliases if a.strip()),
                category=category.strip(),
            )
        )

    schema_version = str(data.get("schema_version", "1.0"))
    return SkillTaxonomy(entries=tuple(entries), schema_version=schema_version)

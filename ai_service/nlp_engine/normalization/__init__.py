"""Skill normalization package."""

from .normalizer import (
    INTERNAL_TO_SCHEMA_MATCH_TYPE,
    NormalizationResult,
    normalize_skill,
    normalize_skill_internal,
    normalize_skills,
)
from .taxonomy import SkillEntry, SkillTaxonomy, load_taxonomy, normalize_surface

__all__ = [
    "INTERNAL_TO_SCHEMA_MATCH_TYPE",
    "NormalizationResult",
    "SkillEntry",
    "SkillTaxonomy",
    "load_taxonomy",
    "normalize_surface",
    "normalize_skill",
    "normalize_skill_internal",
    "normalize_skills",
]

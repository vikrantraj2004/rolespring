"""CareerAI custom NLP and intelligent skill-matching engine."""

from .config import PIPELINE_VERSION
from .exceptions import (
    EmbeddingModelError,
    InputValidationError,
    NLPEngineError,
    SchemaValidationError,
    TaxonomyError,
)
from .extractor.skill_extractor import (
    extract_job_required_skill_ids,
    extract_job_skills,
    extract_resume_skills,
    extract_skills,
)
from .matching.skill_matcher import match_skills, match_skills_from_payload
from .normalization.normalizer import normalize_skill, normalize_skills
from .normalization.taxonomy import SkillEntry, SkillTaxonomy, load_taxonomy

__all__ = [
    "PIPELINE_VERSION",
    "NLPEngineError",
    "InputValidationError",
    "SchemaValidationError",
    "TaxonomyError",
    "EmbeddingModelError",
    "SkillEntry",
    "SkillTaxonomy",
    "load_taxonomy",
    "normalize_skill",
    "normalize_skills",
    "extract_skills",
    "extract_resume_skills",
    "extract_job_skills",
    "extract_job_required_skill_ids",
    "match_skills",
    "match_skills_from_payload",
]

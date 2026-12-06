"""Skill extraction package."""

from .embeddings import (
    get_embedding_model,
    get_taxonomy_embeddings,
    semantic_search_taxonomy,
    taxonomy_pairwise_similarity,
)
from .skill_extractor import (
    extract_job_required_skill_ids,
    extract_job_skills,
    extract_resume_skills,
    extract_skills,
)
from .spacy_pipeline import get_active_spacy_model_name, get_spacy_nlp

__all__ = [
    "get_embedding_model",
    "get_taxonomy_embeddings",
    "semantic_search_taxonomy",
    "taxonomy_pairwise_similarity",
    "get_spacy_nlp",
    "get_active_spacy_model_name",
    "extract_skills",
    "extract_resume_skills",
    "extract_job_skills",
    "extract_job_required_skill_ids",
]

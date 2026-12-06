"""Integration tests exercising the REAL SentenceTransformer all-MiniLM-L6-v2 model.

No monkeypatching or fake embeddings are used in this module. If torch or
sentence-transformers cannot be loaded in the current environment (e.g., Windows
Application Control WinError 4551), these tests are explicitly skipped with the
underlying reason rather than silently falling back.
"""

from __future__ import annotations

import jsonschema
import pytest

from ai_service.nlp_engine import extract_job_skills, extract_resume_skills, match_skills
from ai_service.nlp_engine.config import EMBEDDING_MODEL_NAME
from ai_service.nlp_engine.extractor import embeddings as emb_mod
from ai_service.nlp_engine.normalization.taxonomy import load_taxonomy


def _real_minilm_skip_reason() -> str | None:
    try:
        import torch  # noqa: F401
        from sentence_transformers import SentenceTransformer  # noqa: F401
    except (ImportError, OSError) as exc:
        return f"Real SentenceTransformer/torch unavailable: {type(exc).__name__}: {exc}"

    try:
        backend = emb_mod.get_active_embedding_backend()
    except Exception as exc:
        return f"Failed to initialize embedding backend: {type(exc).__name__}: {exc}"

    if backend != EMBEDDING_MODEL_NAME:
        return f"Active embedding backend is '{backend}', not real '{EMBEDDING_MODEL_NAME}'."
    return None


_SKIP_REASON = _real_minilm_skip_reason()
pytestmark = pytest.mark.skipif(_SKIP_REASON is not None, reason=_SKIP_REASON or "")


def test_real_minilm_model_name_and_384_dimension():
    """Verify the real all-MiniLM-L6-v2 model loads with 384-dim taxonomy embeddings."""
    assert EMBEDDING_MODEL_NAME.endswith("all-MiniLM-L6-v2")
    assert emb_mod.get_active_embedding_backend() == EMBEDDING_MODEL_NAME

    taxonomy = load_taxonomy()
    matrix = emb_mod.get_taxonomy_embeddings(taxonomy)
    assert matrix.shape == (len(taxonomy.entries), 384)


def test_real_minilm_semantic_ordering():
    """Verify related ML concepts score higher than unrelated skills under real MiniLM."""
    sim_ml_dl = emb_mod.taxonomy_pairwise_similarity("machine_learning", "deep_learning")
    sim_ml_comm = emb_mod.taxonomy_pairwise_similarity("machine_learning", "communication")
    assert sim_ml_dl > sim_ml_comm


def test_real_minilm_match_skills_related_skills_separate_from_coverage(
    skill_match_output_schema: dict,
):
    """Verify real MiniLM produces non-empty related_skills without inflating match_percentage."""
    result = match_skills(
        candidate_skills=["python", "machine_learning"],
        required_skills=["python", "deep_learning", "communication"],
        include_semantic_relations=True,
    )
    jsonschema.validate(instance=result, schema=skill_match_output_schema)

    assert result["matched_skills"] == ["python"]
    assert result["missing_skills"] == ["deep_learning", "communication"]
    assert result["match_percentage"] == pytest.approx(33.33, abs=0.01)
    assert len(result["related_skills"]) >= 1
    assert any(
        rel["candidate_skill_id"] == "machine_learning"
        and rel["required_skill_id"] == "deep_learning"
        for rel in result["related_skills"]
    )


@pytest.mark.parametrize(
    "plain_sentence",
    [
        "Candidate excels in teamwork",
        "He reacts quickly",
        "Go ahead and review the notes",
        "She leads the project with confidence",
    ],
)
def test_real_minilm_plain_english_sentences_extract_no_skills(
    plain_sentence: str,
    nlp_output_schema: dict,
):
    """Verify real all-MiniLM-L6-v2 does not turn ordinary English prose/inflections into skills."""
    res_out = extract_resume_skills(plain_sentence, document_id="real_plain_res")
    jd_out = extract_job_skills(plain_sentence, document_id="real_plain_jd")
    jsonschema.validate(instance=res_out, schema=nlp_output_schema)
    jsonschema.validate(instance=jd_out, schema=nlp_output_schema)

    assert res_out["extracted_skills"] == []
    assert jd_out["extracted_skills"] == []


@pytest.mark.parametrize(
    "generic_project_phrase",
    [
        "project goals",
        "multiple projects",
        "project success",
        "project tasks",
        "project stakeholders",
        "project finance",
        "department and project teams",
    ],
)
def test_real_minilm_generic_project_phrases_do_not_match_project_management(
    generic_project_phrase: str,
    nlp_output_schema: dict,
):
    """Verify real all-MiniLM-L6-v2 does not map generic 'project ...' phrases to project_management."""
    out = extract_job_skills(
        f"Responsibilities include {generic_project_phrase}.",
        document_id="real_proj_guard",
    )
    jsonschema.validate(instance=out, schema=nlp_output_schema)
    assert "project_management" not in {item["skill_id"] for item in out["extracted_skills"]}

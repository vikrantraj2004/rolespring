"""Tests for 4-stage skill normalization and false-positive guards."""

from __future__ import annotations

import numpy as np
import pytest

from ai_service.nlp_engine import InputValidationError, normalize_skill, normalize_skills
from ai_service.nlp_engine.normalization.taxonomy import load_taxonomy


def test_exact_match_normalization():
    res = normalize_skill("Python")
    assert res is not None
    assert res["skill_id"] == "python"
    assert res["canonical_name"] == "Python"
    assert res["match_type"] == "exact"
    assert res["internal_method"] == "exact"
    assert res["confidence"] == 1.0


@pytest.mark.parametrize(
    ("raw", "expected_id"),
    [
        ("ReactJS", "react"),
        ("react.js", "react"),
        ("postgres", "postgresql"),
        ("ml", "machine_learning"),
        ("dl", "deep_learning"),
        ("nodejs", "node_js"),
        ("powerbi", "power_bi"),
        ("ms excel", "excel"),
        ("statistical analysis", "statistics"),
        ("structured query language", "sql"),
    ],
)
def test_alias_match_normalization(raw: str, expected_id: str):
    res = normalize_skill(raw, allow_fuzzy=False, allow_semantic=False)
    assert res is not None
    assert res["skill_id"] == expected_id
    assert res["match_type"] == "alias"
    assert res["internal_method"] == "alias"
    assert res["confidence"] == 0.95


@pytest.mark.parametrize(
    ("typo", "expected_id"),
    [
        ("Pytohn", "python"),
        ("Javscript", "javascript"),
        ("Postgress", "postgresql"),
        ("Data Visualisation", "data_visualization"),
        ("data visualizations", "data_visualization"),
        ("Machien Learning", "machine_learning"),
    ],
)
def test_fuzzy_match_maps_to_alias_in_schema(typo: str, expected_id: str):
    res = normalize_skill(typo, allow_fuzzy=True, allow_semantic=False)
    assert res is not None
    assert res["skill_id"] == expected_id
    assert res["internal_method"] == "fuzzy"
    # Schema allows only exact, alias, semantic -> fuzzy resolves to alias
    assert res["match_type"] == "alias"
    assert 0.75 <= res["confidence"] <= 0.92


@pytest.mark.parametrize(
    "bad_fuzzy_phrase",
    [
        "Steep learning",
        "on programming",
        "prompt management",
        "product management",
        "excels",
        "Keep learning in",
        "framework and",
        "planning product",
        "postes",
        "Telecommunications",
        "telecommunications",
        "PostgreDB",
    ],
)
def test_multiword_and_common_word_fuzzy_false_positives_rejected(bad_fuzzy_phrase: str):
    """Regression test: known false-positive English phrases must NOT fuzzy-match."""
    res = normalize_skill(bad_fuzzy_phrase, allow_fuzzy=True, allow_semantic=False)
    assert res is None


@pytest.mark.parametrize(
    "ambiguous_or_unmapped",
    [
        "C",
        "R",
        "Go",
        "NoSQL",
        "MySQL",
        "Java",
        "Docker",
        "Kubernetes",
        "AWS",
        "FastAPI",
    ],
)
def test_short_token_and_confusion_guards_prevent_false_positives(ambiguous_or_unmapped: str):
    res = normalize_skill(ambiguous_or_unmapped, allow_fuzzy=True, allow_semantic=True)
    assert res is None


def test_semantic_match_with_mocked_embeddings(monkeypatch):
    """Test stage-4 semantic normalization routing/threshold logic only.

    Uses mocked orthogonal unit-vector embeddings (NOT the real all-MiniLM-L6-v2 model).
    """
    taxonomy = load_taxonomy()
    num_skills = len(taxonomy.entries)
    dim = num_skills

    # Construct orthogonal unit vectors per taxonomy skill
    eye = np.eye(num_skills, dim, dtype=np.float32)
    dl_idx = next(i for i, e in enumerate(taxonomy.entries) if e.skill_id == "deep_learning")

    # Query vector closely aligned with deep_learning (cosine ~ 0.85)
    query_vec = np.zeros(dim, dtype=np.float32)
    query_vec[dl_idx] = 0.85
    other_idx = (dl_idx + 1) % num_skills
    query_vec[other_idx] = float(np.sqrt(1.0 - 0.85**2))

    from ai_service.nlp_engine.extractor import embeddings as emb_mod

    monkeypatch.setattr(emb_mod, "get_taxonomy_embeddings", lambda tax=None: eye)
    monkeypatch.setattr(emb_mod, "encode_single_cached", lambda q: tuple(float(x) for x in query_vec))

    res = normalize_skill("neural networks", allow_fuzzy=False, allow_semantic=True)
    assert res is not None
    assert res["skill_id"] == "deep_learning"
    assert res["match_type"] == "semantic"
    assert res["internal_method"] == "semantic"
    assert pytest.approx(res["confidence"], abs=1e-4) == 0.85


def test_normalize_skills_batch_preserves_unmapped_terms():
    result = normalize_skills(["Python", "ReactJS", "Pytohn", "Docker", "NoSQL"])
    assert result["canonical_skill_ids"] == ["python", "react"]
    assert result["unmapped_terms"] == ["Docker", "NoSQL"]
    assert len(result["normalized_skills"]) == 3


@pytest.mark.parametrize("bad_input", ["", "   ", None, 123, ["python"]])
def test_normalize_skill_invalid_input_raises(bad_input):
    with pytest.raises(InputValidationError):
        normalize_skill(bad_input)  # type: ignore[arg-type]

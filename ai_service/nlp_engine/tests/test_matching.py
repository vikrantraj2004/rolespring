"""Tests for candidate-to-job skill matching and no-inflation guarantees."""

from __future__ import annotations

import jsonschema
import pytest

from ai_service.nlp_engine import InputValidationError, SchemaValidationError, match_skills
from ai_service.nlp_engine.matching import skill_matcher


def test_skill_matching_exact_coverage_and_no_inflation_with_mocked_embeddings(
    monkeypatch,
    skill_match_output_schema: dict,
):
    """Test skill-matching coverage formula and no-inflation logic only.

    Uses mocked pairwise similarity scores via monkeypatch (NOT the real all-MiniLM-L6-v2 model).
    """

    def _fake_pair_sim(cand_id: str, req_id: str, taxonomy=None) -> float:
        pairs = {
            ("postgresql", "sql"): 0.78,
            ("machine_learning", "deep_learning"): 0.81,
            ("power_bi", "data_visualization"): 0.74,
        }
        return pairs.get((cand_id, req_id), 0.12)

    monkeypatch.setattr(skill_matcher, "taxonomy_pairwise_similarity", _fake_pair_sim)

    # Candidate has 1 of 4 required skills directly (python),
    # plus 3 semantically related skills for the 3 missing required skills.
    result = match_skills(
        candidate_skills=["python", "postgresql", "machine_learning", "power_bi"],
        required_skills=["python", "sql", "deep_learning", "data_visualization"],
        include_semantic_relations=True,
    )
    jsonschema.validate(instance=result, schema=skill_match_output_schema)

    assert result["matched_skills"] == ["python"]
    assert result["missing_skills"] == ["sql", "deep_learning", "data_visualization"]
    # 1 / 4 * 100 = 25.0 — related skills MUST NOT inflate this percentage
    assert result["match_percentage"] == 25.0
    assert result["matching_method"] == "exact_canonical_with_semantic_relations"
    assert len(result["related_skills"]) == 3
    assert result["related_skills"][0] == {
        "candidate_skill_id": "machine_learning",
        "required_skill_id": "deep_learning",
        "similarity_score": 0.81,
    }


def test_skill_matching_without_semantic_relations(skill_match_output_schema: dict):
    result = match_skills(
        candidate_skills=["python", "sql"],
        required_skills=["python", "sql", "communication"],
        include_semantic_relations=False,
    )
    jsonschema.validate(instance=result, schema=skill_match_output_schema)

    assert result["matched_skills"] == ["python", "sql"]
    assert result["missing_skills"] == ["communication"]
    assert result["related_skills"] == []
    assert result["match_percentage"] == pytest.approx(66.67, abs=0.01)
    assert result["matching_method"] == "exact_canonical_only"


def test_skill_matching_empty_required_skills(skill_match_output_schema: dict):
    result = match_skills(candidate_skills=["python"], required_skills=[])
    jsonschema.validate(instance=result, schema=skill_match_output_schema)
    assert result["matched_skills"] == []
    assert result["missing_skills"] == []
    assert result["match_percentage"] == 0.0


def test_skill_matching_rejects_unknown_canonical_ids():
    with pytest.raises(InputValidationError, match="Unknown canonical skill_id"):
        match_skills(
            candidate_skills=["python"],
            required_skills=["invented_skill_id"],
        )


def test_skill_matching_output_regex_enforcement():
    with pytest.raises(SchemaValidationError, match="invalid skill_id format"):
        skill_matcher._enforce_output_skill_id_regex(
            {
                "matched_skills": ["Invalid-ID"],
                "related_skills": [],
                "missing_skills": [],
                "match_percentage": 100.0,
                "matching_method": "exact_canonical_only",
            }
        )

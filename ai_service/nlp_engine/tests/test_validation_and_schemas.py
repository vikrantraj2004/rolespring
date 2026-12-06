"""Tests for input validation, schema enforcement, and error handling."""

from __future__ import annotations

import inspect
import json
from pathlib import Path

import pytest

from ai_service.nlp_engine import (
    InputValidationError,
    extract_job_skills,
    extract_resume_skills,
    extract_skills,
    match_skills,
    match_skills_from_payload,
    normalize_skills,
)
from ai_service.nlp_engine.evaluation import evaluate_on_jobs as eval_mod
from ai_service.nlp_engine.evaluation import score_review as score_mod


@pytest.mark.parametrize("bad_text", ["", "   \n\t ", None, 42, ["Python"]])
def test_extract_resume_and_job_reject_invalid_text(bad_text):
    with pytest.raises(InputValidationError):
        extract_resume_skills(bad_text)  # type: ignore[arg-type]
    with pytest.raises(InputValidationError):
        extract_job_skills(bad_text)  # type: ignore[arg-type]


@pytest.mark.parametrize(
    "bad_payload",
    [
        None,
        "raw string",
        {},
        {"document_id": "1", "document_type": "invalid_type", "language": "en", "text": "Python"},
        {"document_id": "", "document_type": "resume", "language": "en", "text": "Python"},
        {"document_id": "1", "document_type": "resume", "language": "en", "text": "Python", "extra": 1},
    ],
)
def test_extract_skills_rejects_invalid_schema_payloads(bad_payload):
    with pytest.raises(InputValidationError):
        extract_skills(bad_payload)  # type: ignore[arg-type]


@pytest.mark.parametrize(
    "bad_payload",
    [
        None,
        "not a dict",
        {"candidate_skills": ["python"]},  # missing required_skills
        {"candidate_skills": ["Python"], "required_skills": ["python"]},  # uppercase violates pattern
        {"candidate_skills": ["python", "python"], "required_skills": ["sql"]},  # duplicate items
        {"candidate_skills": ["python"], "required_skills": ["sql"], "extra": True},
    ],
)
def test_match_skills_from_payload_rejects_invalid_inputs(bad_payload):
    with pytest.raises(InputValidationError):
        match_skills_from_payload(bad_payload)  # type: ignore[arg-type]


def test_match_skills_rejects_string_instead_of_sequence():
    with pytest.raises(InputValidationError):
        match_skills("python", ["python"])  # type: ignore[arg-type]


def test_normalize_skills_rejects_non_sequence_or_empty_items():
    with pytest.raises(InputValidationError):
        normalize_skills("python")  # type: ignore[arg-type]
    with pytest.raises(InputValidationError):
        normalize_skills(["python", ""])


def test_evaluate_on_jobs_default_semantic_csv_protects_labelled_file(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
):
    """Ensure evaluate_on_jobs defaults to semantic_review_latest.csv while score_review keeps semantic_review.csv."""
    assert eval_mod.DEFAULT_SEMANTIC_CSV_PATH.name == "semantic_review_latest.csv"
    assert score_mod.DEFAULT_CSV_PATH.name == "semantic_review.csv"
    assert eval_mod.DEFAULT_SEMANTIC_CSV_PATH != score_mod.DEFAULT_CSV_PATH
    assert (
        inspect.signature(eval_mod.evaluate_dataset).parameters["semantic_csv_path"].default
        == eval_mod.DEFAULT_SEMANTIC_CSV_PATH
    )

    labelled_csv = score_mod.DEFAULT_CSV_PATH
    labelled_before = labelled_csv.read_bytes()

    synthetic_jsonl = tmp_path / "syn_jobs.jsonl"
    synthetic_jsonl.write_text(
        json.dumps(
            {
                "job_id": "syn_eval_001",
                "title": "Python Engineer",
                "description": "SYNTHETIC: Build Python and SQL pipelines.",
                "required_skills": ["python", "sql"],
            }
        )
        + "\n",
        encoding="utf-8",
    )

    # Verify CLI defaults write to semantic_review_latest.csv (not semantic_review.csv)
    captured: dict[str, Path] = {}

    def _fake_evaluate_dataset(jsonl_path: Path, **kwargs):
        captured["semantic_csv_path"] = kwargs["semantic_csv_path"]
        return {
            "dev_records": 1,
            "held_out_records": 0,
            "total_records": 1,
            "elapsed_seconds": 0.01,
            "semantic_review_row_count": 0,
            "environment": {"os": "test", "python": "3", "embedding_backend": "m", "tokenizer_backend": "t"},
            "held_out": {
                "allow_semantic_true": {
                    "coverage_count": 0, "total_records": 0, "coverage_pct": 0.0,
                    "mean_jaccard_all": 1.0, "only_nlp_engine_instances": 0,
                    "match_type_stats": {"exact": {"count": 0}, "alias": {"count": 0}, "semantic": {"count": 0}},
                    "internal_alias_breakdown": {"fuzzy_derived": 0},
                },
                "allow_semantic_false": {
                    "coverage_count": 0, "total_records": 0, "coverage_pct": 0.0,
                    "mean_jaccard_all": 1.0, "only_nlp_engine_instances": 0,
                    "match_type_stats": {"exact": {"count": 0}, "alias": {"count": 0}, "semantic": {"count": 0}},
                    "internal_alias_breakdown": {"fuzzy_derived": 0},
                },
            },
        }

    monkeypatch.setattr(eval_mod, "evaluate_dataset", _fake_evaluate_dataset)
    eval_mod.main([str(synthetic_jsonl), "--output-report", str(tmp_path / "report.md")])
    assert captured["semantic_csv_path"] == eval_mod.DEFAULT_SEMANTIC_CSV_PATH

    override_csv = tmp_path / "custom_review.csv"
    eval_mod.main(
        [
            str(synthetic_jsonl),
            "--output-report",
            str(tmp_path / "report.md"),
            "--output-semantic-csv",
            str(override_csv),
        ]
    )
    assert captured["semantic_csv_path"] == override_csv
    assert labelled_csv.read_bytes() == labelled_before

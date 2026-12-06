"""Synchronous unit and service-level tests for Phase 3B2 job ranking correction.

Avoids FastAPI TestClient / AnyIO socketpair startup and disables startup
embedding warmup so verification runs offline without model downloads.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[3]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from ai_service.api.config import DEFAULT_JOBS_PATH, SHARED_DIR, Settings
from ai_service.api.services import AIServiceState, compute_job_ranking_score

SOFT_SKILL_IDS = frozenset({"communication"})


def test_compute_job_ranking_score_scenarios():
    multi_strong_score, multi_strong_factors = compute_job_ranking_score(
        required_skills=["python", "sql", "communication"],
        skill_match={
            "matched_skills": ["python", "sql", "communication"],
            "related_skills": [],
            "missing_skills": [],
            "match_percentage": 100.0,
            "matching_method": "exact_canonical_only",
        },
        soft_skill_ids=SOFT_SKILL_IDS,
    )
    entry_two_score, entry_two_factors = compute_job_ranking_score(
        required_skills=["python", "sql"],
        skill_match={
            "matched_skills": ["python", "sql"],
            "related_skills": [],
            "missing_skills": [],
            "match_percentage": 100.0,
            "matching_method": "exact_canonical_only",
        },
        soft_skill_ids=SOFT_SKILL_IDS,
    )
    entry_one_tech_score, _ = compute_job_ranking_score(
        required_skills=["python"],
        skill_match={
            "matched_skills": ["python"],
            "related_skills": [],
            "missing_skills": [],
            "match_percentage": 100.0,
            "matching_method": "exact_canonical_only",
        },
        soft_skill_ids=SOFT_SKILL_IDS,
    )
    multi_partial_score, _ = compute_job_ranking_score(
        required_skills=["python", "sql", "postgresql", "machine_learning"],
        skill_match={
            "matched_skills": ["python", "sql"],
            "related_skills": [],
            "missing_skills": ["postgresql", "machine_learning"],
            "match_percentage": 50.0,
            "matching_method": "exact_canonical_only",
        },
        soft_skill_ids=SOFT_SKILL_IDS,
    )
    comm_partial_tech_score, _ = compute_job_ranking_score(
        required_skills=["communication", "python", "sql"],
        skill_match={
            "matched_skills": ["communication"],
            "related_skills": [],
            "missing_skills": ["python", "sql"],
            "match_percentage": 33.33,
            "matching_method": "exact_canonical_only",
        },
        soft_skill_ids=SOFT_SKILL_IDS,
    )
    comm_only_score, comm_only_factors = compute_job_ranking_score(
        required_skills=["communication"],
        skill_match={
            "matched_skills": ["communication"],
            "related_skills": [],
            "missing_skills": [],
            "match_percentage": 100.0,
            "matching_method": "exact_canonical_only",
        },
        soft_skill_ids=SOFT_SKILL_IDS,
    )
    semantic_only_score, _ = compute_job_ranking_score(
        required_skills=["deep_learning"],
        skill_match={
            "matched_skills": [],
            "related_skills": [
                {
                    "candidate_skill_id": "machine_learning",
                    "required_skill_id": "deep_learning",
                    "similarity_score": 0.65,
                }
            ],
            "missing_skills": ["deep_learning"],
            "match_percentage": 0.0,
            "matching_method": "exact_canonical_with_semantic_relations",
        },
        soft_skill_ids=SOFT_SKILL_IDS,
    )
    no_skills_score, no_skills_factors = compute_job_ranking_score(
        required_skills=[],
        skill_match={
            "matched_skills": [],
            "related_skills": [],
            "missing_skills": [],
            "match_percentage": 0.0,
            "matching_method": "exact_canonical_only",
        },
        soft_skill_ids=SOFT_SKILL_IDS,
    )

    assert multi_strong_factors["soft_skill_only"] is False
    assert entry_two_factors["soft_skill_only"] is False
    assert comm_only_factors["soft_skill_only"] is True
    assert no_skills_factors["required_skill_count"] == 0

    assert multi_strong_score > entry_two_score > entry_one_tech_score > multi_partial_score
    assert multi_partial_score > comm_partial_tech_score > comm_only_score
    assert comm_only_score > semantic_only_score > no_skills_score
    assert no_skills_score == 0.0


def test_sync_match_jobs_ranking_and_preserved_match_percentage(tmp_path: Path):
    custom_jobs = [
        {
            "job_id": "job_comm_only",
            "source": "linkedin",
            "original_job_id": "1",
            "title": "General Coordinator",
            "description": "Strong communication skills required.",
            "career_category_id": "consultant",
            "required_skills": ["communication"],
            "experience_level": "mid_level",
            "language": "en",
            "collected_at": "2026-04-30",
        },
        {
            "job_id": "job_multi_strong",
            "source": "linkedin",
            "original_job_id": "2",
            "title": "Backend Python Data Engineer",
            "description": "Python, SQL, and Communication required.",
            "career_category_id": "software_engineer",
            "required_skills": ["python", "sql", "communication"],
            "experience_level": "mid_level",
            "language": "en",
            "collected_at": "2026-04-30",
        },
        {
            "job_id": "job_multi_partial",
            "source": "linkedin",
            "original_job_id": "3",
            "title": "Senior Data Platform Engineer",
            "description": "Python, SQL, PostgreSQL, and Machine Learning.",
            "career_category_id": "ai_ml_engineer",
            "required_skills": ["python", "sql", "postgresql", "machine_learning"],
            "experience_level": "senior",
            "language": "en",
            "collected_at": "2026-04-30",
        },
        {
            "job_id": "job_entry_few",
            "source": "linkedin",
            "original_job_id": "4",
            "title": "Junior Python & SQL Analyst",
            "description": "Entry level Python and SQL role.",
            "career_category_id": "data_analyst",
            "required_skills": ["python", "sql"],
            "experience_level": "entry_level",
            "language": "en",
            "collected_at": "2026-04-30",
        },
        {
            "job_id": "job_entry_one_tech",
            "source": "linkedin",
            "original_job_id": "5",
            "title": "Entry Level Python Developer",
            "description": "Entry level Python programming role.",
            "career_category_id": "software_engineer",
            "required_skills": ["python"],
            "experience_level": "entry_level",
            "language": "en",
            "collected_at": "2026-04-30",
        },
        {
            "job_id": "job_no_skills",
            "source": "linkedin",
            "original_job_id": "6",
            "title": "Product Operations Associate",
            "description": "General operations support.",
            "career_category_id": "product_manager",
            "required_skills": [],
            "experience_level": "entry_level",
            "language": "en",
            "collected_at": "2026-04-30",
        },
    ]
    jobs_file = tmp_path / "custom_jobs.jsonl"
    jobs_file.write_text(
        "\n".join(json.dumps(row) for row in custom_jobs) + "\n",
        encoding="utf-8",
    )

    state = AIServiceState.initialize(
        Settings(
            shared_dir=SHARED_DIR,
            jobs_path=jobs_file,
            artifacts_dir=tmp_path / "missing_artifacts",
            default_career_model="svm",
            warm_embeddings_on_startup=False,
        )
    )
    assert state.nlp_ready is True
    assert state.catalog is not None

    # Scenario 1: Candidate with Python, SQL, Communication
    tech_res = state.match_jobs(
        candidate_skills=["Python", "SQL", "Communication"],
        limit=10,
        include_semantic_relations=False,
        predict_career=False,
    )
    assert tech_res["ranking_method"] == "composite_skill_ranking_v1"
    ordered_ids = [item["job"]["job_id"] for item in tech_res["matches"]]
    by_id = {item["job"]["job_id"]: item for item in tech_res["matches"]}

    # match_percentage stays exact required-skill coverage
    assert by_id["job_multi_strong"]["skill_match"]["match_percentage"] == 100.0
    assert by_id["job_entry_few"]["skill_match"]["match_percentage"] == 100.0
    assert by_id["job_entry_one_tech"]["skill_match"]["match_percentage"] == 100.0
    assert by_id["job_multi_partial"]["skill_match"]["match_percentage"] == 50.0
    assert by_id["job_comm_only"]["skill_match"]["match_percentage"] == 100.0
    assert by_id["job_no_skills"]["skill_match"]["match_percentage"] == 0.0

    # Ranking places strong/entry-level/partial technical matches above comm-only, and untagged last
    assert ordered_ids.index("job_multi_strong") < ordered_ids.index("job_entry_few")
    assert ordered_ids.index("job_entry_few") < ordered_ids.index("job_entry_one_tech")
    assert ordered_ids.index("job_entry_one_tech") < ordered_ids.index("job_multi_partial")
    assert ordered_ids.index("job_multi_partial") < ordered_ids.index("job_comm_only")
    assert ordered_ids[-1] == "job_no_skills"

    # Scenario 2: Candidate possessing only Communication + unmapped skills
    comm_res = state.match_jobs(
        candidate_skills=["Communication", "Problem Solving", "Adaptability"],
        limit=10,
        include_semantic_relations=False,
        predict_career=False,
    )
    assert comm_res["candidate_profile"]["canonical_skill_ids"] == ["communication"]
    assert comm_res["candidate_profile"]["unmapped_skills"] == [
        "Problem Solving",
        "Adaptability",
    ]
    comm_ids = [item["job"]["job_id"] for item in comm_res["matches"]]
    comm_by_id = {item["job"]["job_id"]: item for item in comm_res["matches"]}

    assert comm_by_id["job_multi_strong"]["skill_match"]["match_percentage"] == 33.33
    assert comm_by_id["job_comm_only"]["skill_match"]["match_percentage"] == 100.0
    assert comm_ids.index("job_multi_strong") < comm_ids.index("job_comm_only")
    assert comm_ids.index("job_comm_only") < comm_ids.index("job_no_skills")


def test_sync_real_catalog_ranking_no_warmup(tmp_path: Path):
    state = AIServiceState.initialize(
        Settings(
            shared_dir=SHARED_DIR,
            jobs_path=DEFAULT_JOBS_PATH,
            artifacts_dir=tmp_path / "missing_artifacts",
            default_career_model="svm",
            warm_embeddings_on_startup=False,
        )
    )
    assert state.nlp_ready is True
    assert state.catalog is not None
    assert len(state.catalog.jobs) == 906

    comm_res = state.match_jobs(
        candidate_skills=["Communication", "Problem Solving", "Adaptability"],
        limit=20,
        include_semantic_relations=False,
        predict_career=False,
    )
    assert len(comm_res["matches"]) == 20
    assert all(
        not item["ranking_factors"]["soft_skill_only"] for item in comm_res["matches"]
    )
    assert all(
        len(item["skill_match"]["missing_skills"]) >= 1 for item in comm_res["matches"]
    )
    # Coverage percentage remains 50.0% for 1/2 skill matches
    assert all(
        item["skill_match"]["match_percentage"] == 50.0 for item in comm_res["matches"]
    )

    tech_res = state.match_jobs(
        candidate_skills=["Python", "SQL", "Communication"],
        limit=20,
        include_semantic_relations=False,
        predict_career=False,
    )
    assert len(tech_res["matches"]) == 20
    assert tech_res["matches"][0]["skill_match"]["match_percentage"] == 100.0
    assert len(tech_res["matches"][0]["skill_match"]["matched_skills"]) == 3

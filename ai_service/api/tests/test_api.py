"""Integration tests for the RoleSpring FastAPI AI service (ai_service/api)."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

REPO_ROOT = Path(__file__).resolve().parents[3]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from ai_service.api.config import SHARED_DIR, Settings
from ai_service.api.contracts import load_shared_contracts
from ai_service.api.main import app, create_app


@pytest.fixture(scope="module")
def contracts():
    return load_shared_contracts(SHARED_DIR)


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as test_client:
        yield test_client


def test_health_endpoint(client: TestClient):
    resp = client.get("/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["nlp"]["ready"] is True
    assert data["nlp"]["taxonomy_skill_count"] == 16
    assert data["career_models"]["ready"] is True
    assert data["career_models"]["default_model_type"] == "svm"
    assert data["career_models"]["model_name"] == "tfidf_linear_svm"
    assert data["career_models"]["score_type"] == "normalized_score"
    assert "ux_ui_designer" in data["career_models"]["missing_categories"]
    assert data["job_catalog"]["ready"] is True
    assert data["job_catalog"]["record_count"] == 906
    assert data["job_catalog"]["source"] == "ai_service/data_pipeline/outputs/jobs_clean.jsonl"


def test_nlp_extract_skills_validates_schemas(client: TestClient, contracts):
    payload = {
        "document_id": "api_test_res_01",
        "document_type": "resume",
        "language": "en",
        "text": "Developed Python APIs, ReactJS frontends, PostgreSQL schemas, and Docker containers.",
    }
    contracts.validate(payload, "nlp_input.schema.json")
    resp = client.post("/nlp/extract-skills", json=payload)
    assert resp.status_code == 200
    body = resp.json()
    contracts.validate(body, "nlp_output.schema.json")

    skill_ids = {item["skill_id"] for item in body["extracted_skills"]}
    assert {"python", "react", "postgresql"} <= skill_ids
    assert any(term.lower() == "docker" for term in body["unmapped_terms"])


def test_nlp_extract_skills_rejects_invalid_input(client: TestClient):
    resp = client.post(
        "/nlp/extract-skills",
        json={"document_id": "doc1", "document_type": "resume", "language": "en", "text": "   "},
    )
    assert resp.status_code == 422

    resp_extra = client.post(
        "/nlp/extract-skills",
        json={
            "document_id": "doc1",
            "document_type": "resume",
            "language": "en",
            "text": "Python",
            "extra": True,
        },
    )
    assert resp_extra.status_code == 422


def test_nlp_normalize_skills_separates_unmapped_terms(client: TestClient):
    resp = client.post(
        "/nlp/normalize-skills",
        json={"skills": ["React", "Node.js", "AWS", "Docker", "  "]},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["canonical_skill_ids"] == ["react", "node_js"]
    assert body["unmapped_terms"] == ["AWS", "Docker"]


def test_nlp_match_skills_canonical_and_ui_graceful(client: TestClient, contracts):
    # 1. Strict canonical input -> strict skill_match_output.schema.json output
    canonical_req = {
        "candidate_skills": ["python", "machine_learning"],
        "required_skills": ["python", "sql"],
        "include_semantic_relations": True,
    }
    contracts.validate(canonical_req, "skill_match_input.schema.json")
    resp = client.post("/nlp/match-skills", json=canonical_req)
    assert resp.status_code == 200
    body = resp.json()
    contracts.validate(body, "skill_match_output.schema.json")
    assert body["matched_skills"] == ["python"]
    assert body["missing_skills"] == ["sql"]
    assert body["match_percentage"] == 50.0

    # 2. Frontend display names + extracted skill objects + unsupported UI skills
    ui_req = {
        "candidate_skills": [
            {"skill_id": "python", "canonical_name": "Python"},
            "React",
            "AWS",
        ],
        "required_skills": ["React", "SQL", "Docker", "TensorFlow"],
        "include_semantic_relations": True,
    }
    resp_ui = client.post("/nlp/match-skills", json=ui_req)
    assert resp_ui.status_code == 200
    ui_body = resp_ui.json()
    contracts.validate(ui_body, "skill_match_output.schema.json")
    assert ui_body["matched_skills"] == ["react"]
    assert ui_body["missing_skills"] == ["sql"]
    assert ui_body["match_percentage"] == 50.0
    assert json.loads(resp_ui.headers["X-Unmapped-Candidate-Skills"]) == ["AWS"]
    assert json.loads(resp_ui.headers["X-Unmapped-Required-Skills"]) == ["Docker", "TensorFlow"]

    # 3. Optional include_unmapped=true returns unmapped lists in JSON body
    resp_ext = client.post("/nlp/match-skills?include_unmapped=true", json=ui_req)
    assert resp_ext.status_code == 200
    ext_body = resp_ext.json()
    assert ext_body["unmapped_candidate_skills"] == ["AWS"]
    assert ext_body["unmapped_required_skills"] == ["Docker", "TensorFlow"]


def test_career_predict_defaults_to_svm_and_validates(client: TestClient, contracts):
    payload = {
        "text": "Build Python machine learning and deep learning production systems.",
        "language": "en",
        "top_k": 3,
    }
    contracts.validate(payload, "prediction_input.schema.json")
    resp = client.post("/career/predict", json=payload)
    assert resp.status_code == 200
    body = resp.json()
    contracts.validate(body, "prediction_output.schema.json")
    assert body["model_name"] == "tfidf_linear_svm"
    assert body["score_type"] == "normalized_score"
    assert body["predictions"][0]["career_category_id"] == "ai_ml_engineer"

    # Reject unsupported language and invalid top_k
    assert client.post("/career/predict", json={"text": "Python", "language": "fr"}).status_code == 422
    assert client.post("/career/predict", json={"text": "Python", "top_k": 8}).status_code == 422
    assert client.post("/career/predict", json={"text": "   "}).status_code == 422


def test_jobs_list_and_filtering(client: TestClient, contracts):
    resp = client.get("/jobs?limit=5&offset=0")
    assert resp.status_code == 200
    body = resp.json()
    assert body["total"] == 906
    assert len(body["jobs"]) == 5
    for job in body["jobs"]:
        contracts.validate(job, "job_record.schema.json")

    # Supports UI display role & skill name normalization
    resp_filtered = client.get("/jobs?category=AI%20/%20ML%20Engineer&skill=Python&limit=3")
    assert resp_filtered.status_code == 200
    filtered = resp_filtered.json()
    assert filtered["total"] > 0
    for job in filtered["jobs"]:
        assert job["career_category_id"] == "ai_ml_engineer"
        assert "python" in job["required_skills"]


def test_jobs_match_end_to_end(client: TestClient, contracts):
    resp = client.post(
        "/jobs/match",
        json={
            "resume_text": (
                "Senior Python and Machine Learning Engineer with SQL, Deep Learning, "
                "Communication, Docker, and Kubernetes experience."
            ),
            "candidate_skills": ["React", "AWS"],
            "limit": 5,
            "include_semantic_relations": True,
            "predict_career": True,
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    profile = body["candidate_profile"]
    assert "python" in profile["canonical_skill_ids"]
    assert "react" in profile["canonical_skill_ids"]
    assert any(t.lower() == "aws" for t in profile["unmapped_skills"])
    assert profile["career_prediction"] is not None
    contracts.validate(profile["career_prediction"], "prediction_output.schema.json")
    assert len(body["matches"]) == 5
    for item in body["matches"]:
        contracts.validate(item["job"], "job_record.schema.json")
        contracts.validate(item["skill_match"], "skill_match_output.schema.json")
        assert isinstance(item["ranking_score"], (int, float))
        assert "ranking_factors" in item


def test_jobs_match_ranking_scenarios_and_preserved_match_percentage(tmp_path: Path):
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

    test_settings = Settings(
        shared_dir=SHARED_DIR,
        jobs_path=jobs_file,
        artifacts_dir=tmp_path / "missing_artifacts",
        default_career_model="svm",
        warm_embeddings_on_startup=False,
    )
    custom_app = create_app(test_settings)
    with TestClient(custom_app) as custom_client:
        # Scenario 1: Candidate with multi-skill technical + communication profile
        resp = custom_client.post(
            "/jobs/match",
            json={
                "candidate_skills": ["Python", "SQL", "Communication"],
                "limit": 10,
                "include_semantic_relations": False,
                "predict_career": False,
            },
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["ranking_method"] == "composite_skill_ranking_v1"

        ordered_ids = [item["job"]["job_id"] for item in body["matches"]]
        by_id = {item["job"]["job_id"]: item for item in body["matches"]}

        # Raw match_percentage must remain exact required-skill coverage
        assert by_id["job_multi_strong"]["skill_match"]["match_percentage"] == 100.0
        assert by_id["job_entry_few"]["skill_match"]["match_percentage"] == 100.0
        assert by_id["job_entry_one_tech"]["skill_match"]["match_percentage"] == 100.0
        assert by_id["job_multi_partial"]["skill_match"]["match_percentage"] == 50.0
        assert by_id["job_comm_only"]["skill_match"]["match_percentage"] == 100.0
        assert by_id["job_no_skills"]["skill_match"]["match_percentage"] == 0.0

        # Strong multi-skill & entry-level technical jobs must outrank soft-skill-only job;
        # partial 50% technical job (2/4) must also outrank 100% Communication-only job;
        # untagged job ranks last.
        assert ordered_ids.index("job_multi_strong") < ordered_ids.index("job_entry_few")
        assert ordered_ids.index("job_entry_few") < ordered_ids.index("job_comm_only")
        assert ordered_ids.index("job_entry_one_tech") < ordered_ids.index("job_comm_only")
        assert ordered_ids.index("job_multi_partial") < ordered_ids.index("job_comm_only")
        assert ordered_ids[-1] == "job_no_skills"
        assert by_id["job_comm_only"]["ranking_factors"]["soft_skill_only"] is True
        assert by_id["job_entry_few"]["ranking_factors"]["soft_skill_only"] is False

        # Scenario 2: Candidate possessing only Communication + unmapped soft skills
        resp_comm = custom_client.post(
            "/jobs/match",
            json={
                "candidate_skills": ["Communication", "Problem Solving", "Adaptability"],
                "limit": 10,
                "include_semantic_relations": False,
                "predict_career": False,
            },
        )
        assert resp_comm.status_code == 200
        comm_body = resp_comm.json()
        assert comm_body["candidate_profile"]["canonical_skill_ids"] == ["communication"]
        assert comm_body["candidate_profile"]["unmapped_skills"] == [
            "Problem Solving",
            "Adaptability",
        ]

        comm_ids = [item["job"]["job_id"] for item in comm_body["matches"]]
        comm_by_id = {item["job"]["job_id"]: item for item in comm_body["matches"]}
        assert comm_by_id["job_multi_strong"]["skill_match"]["match_percentage"] == 33.33
        assert comm_by_id["job_comm_only"]["skill_match"]["match_percentage"] == 100.0
        assert comm_ids.index("job_multi_strong") < comm_ids.index("job_comm_only")
        assert comm_ids.index("job_comm_only") < comm_ids.index("job_no_skills")


def test_real_catalog_communication_only_profile_surfaces_technical_gaps(client: TestClient):
    resp = client.post(
        "/jobs/match",
        json={
            "candidate_skills": ["Communication", "Problem Solving", "Adaptability"],
            "limit": 20,
            "include_semantic_relations": True,
            "predict_career": False,
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert len(body["matches"]) == 20
    # Top 20 should no longer be dominated exclusively by 1-skill communication-only jobs
    non_soft_top = [
        item for item in body["matches"] if not item["ranking_factors"]["soft_skill_only"]
    ]
    assert len(non_soft_top) == 20
    assert all(len(item["skill_match"]["missing_skills"]) >= 1 for item in non_soft_top)


def test_graceful_degradation_when_catalog_or_models_missing(tmp_path: Path):
    degraded_settings = Settings(
        shared_dir=SHARED_DIR,
        jobs_path=tmp_path / "missing_jobs.jsonl",
        artifacts_dir=tmp_path / "missing_artifacts",
        default_career_model="svm",
        warm_embeddings_on_startup=False,
    )
    degraded_app = create_app(degraded_settings)
    with TestClient(degraded_app) as degraded_client:
        health = degraded_client.get("/health").json()
        assert health["status"] == "degraded"
        assert health["nlp"]["ready"] is True
        assert health["career_models"]["ready"] is False
        assert health["job_catalog"]["ready"] is False

        assert degraded_client.get("/jobs").status_code == 503
        assert degraded_client.post("/career/predict", json={"text": "Python engineer"}).status_code == 503
        assert (
            degraded_client.post("/jobs/match", json={"candidate_skills": ["Python"]}).status_code
            == 503
        )

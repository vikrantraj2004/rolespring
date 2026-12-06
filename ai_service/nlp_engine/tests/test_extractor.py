"""Tests for resume and job-description skill extraction."""

from __future__ import annotations

import jsonschema
import numpy as np
import pytest

from ai_service.nlp_engine import (
    extract_job_required_skill_ids,
    extract_job_skills,
    extract_resume_skills,
)
from ai_service.nlp_engine.extractor import embeddings as emb_mod
from ai_service.nlp_engine.extractor import spacy_pipeline as spacy_mod
from ai_service.nlp_engine.extractor.spacy_pipeline import clean_span_bounds
from ai_service.nlp_engine.normalization.taxonomy import load_taxonomy


def test_resume_extraction_exact_alias_unmapped_and_evidence(
    synthetic_resume_text: str,
    nlp_output_schema: dict,
):
    output = extract_resume_skills(
        synthetic_resume_text,
        document_id="syn_res_01",
    )
    jsonschema.validate(instance=output, schema=nlp_output_schema)

    assert output["document_id"] == "syn_res_01"
    extracted_by_id = {item["skill_id"]: item for item in output["extracted_skills"]}

    # Exact & alias hits
    assert extracted_by_id["python"]["match_type"] == "exact"
    assert extracted_by_id["typescript"]["match_type"] == "exact"
    assert extracted_by_id["react"]["match_type"] == "alias"
    assert extracted_by_id["react"]["matched_text"] == "ReactJS"
    assert extracted_by_id["node_js"]["match_type"] == "exact"
    assert extracted_by_id["postgresql"]["match_type"] == "alias"
    assert extracted_by_id["power_bi"]["match_type"] == "alias"
    assert extracted_by_id["statistics"]["match_type"] == "alias"
    assert extracted_by_id["data_visualization"]["match_type"] == "exact"

    # Guard: "Postgres" must NOT also falsely trigger "sql"
    assert "sql" not in extracted_by_id

    # Missing taxonomy skills appear in unmapped_terms, never invented as canonical IDs
    unmapped_lower = {t.lower() for t in output["unmapped_terms"]}
    assert "docker" in unmapped_lower
    assert "aws" in unmapped_lower

    # Every extracted item carries evidence containing its matched_text, exact offsets, and valid confidence
    for item in output["extracted_skills"]:
        assert synthetic_resume_text[item["start_char"]:item["end_char"]] == item["matched_text"]
        assert item["matched_text"] in item["evidence"]
        assert 0.0 <= item["confidence"] <= 1.0
        assert "proficiency" not in item


def test_job_description_extraction_and_required_ids(
    synthetic_job_description_text: str,
    nlp_output_schema: dict,
):
    output = extract_job_skills(synthetic_job_description_text, document_id="syn_jd_01")
    jsonschema.validate(instance=output, schema=nlp_output_schema)

    required_ids = extract_job_required_skill_ids(
        synthetic_job_description_text,
        document_id="syn_jd_01",
    )
    assert set(required_ids) == {
        "python",
        "sql",
        "machine_learning",
        "deep_learning",
        "data_visualization",
        "communication",
    }
    unmapped_lower = {t.lower() for t in output["unmapped_terms"]}
    assert "kubernetes" in unmapped_lower
    assert "fastapi" in unmapped_lower


def test_fuzzy_extraction_from_resume_text(nlp_output_schema: dict):
    synthetic_text = "SYNTHETIC RESUME: Experienced with Pytohn, Javscript, and Postgress."
    output = extract_resume_skills(synthetic_text, document_id="syn_res_fuzzy")
    jsonschema.validate(instance=output, schema=nlp_output_schema)

    extracted = {item["skill_id"]: item for item in output["extracted_skills"]}
    assert {"python", "javascript", "postgresql"}.issubset(extracted.keys())
    # Schema forbids "fuzzy"; mapped cleanly to "alias"
    assert extracted["python"]["match_type"] == "alias"
    assert extracted["python"]["matched_text"] == "Pytohn"


def test_fuzzy_regression_rejects_bad_phrases_and_keeps_typos(nlp_output_schema: dict):
    """Regression test on full text extraction for known fuzzy false positives vs valid typos."""
    synthetic_text = (
        "SYNTHETIC JD: Steep learning curve on programming tasks and prompt management. "
        "Candidate excels in product management. Valid typos: Pytohn, Javscript, Machien Learning."
    )
    output = extract_job_skills(synthetic_text, document_id="syn_jd_fuzzy_regression")
    jsonschema.validate(instance=output, schema=nlp_output_schema)

    extracted = {item["skill_id"]: item for item in output["extracted_skills"]}
    assert "deep_learning" not in extracted
    assert "project_management" not in extracted
    assert "excel" not in extracted
    assert set(extracted.keys()) == {"python", "javascript", "machine_learning"}
    assert extracted["python"]["matched_text"] == "Pytohn"
    assert extracted["javascript"]["matched_text"] == "Javscript"
    assert extracted["machine_learning"]["matched_text"] == "Machien Learning"


def test_fuzzy_rejected_for_postes_telecommunications_and_french_sentences(nlp_output_schema: dict):
    """Regression test: 'postes', 'Telecommunications', and non-English sentences skip fuzzy."""
    french_text = (
        "SYNTHETIC JD: Il existe des postes adaptés à vos aspirations et à vos compétences "
        "avec Pytohn et Postgress pour le développement."
    )
    # 1. Explicit non-English language tag skips fuzzy even for valid typos
    out_fr = extract_job_skills(french_text, document_id="syn_jd_fr_tag", language="fr")
    jsonschema.validate(instance=out_fr, schema=nlp_output_schema)
    assert out_fr["extracted_skills"] == []

    # 2. Even with language="en", sentence-level French boilerplate skips fuzzy matching
    out_en_flag = extract_job_skills(french_text, document_id="syn_jd_fr_sent", language="en")
    jsonschema.validate(instance=out_en_flag, schema=nlp_output_schema)
    assert out_en_flag["extracted_skills"] == []

    # 3. English text with Telecommunications / postes produces no false fuzzy hits
    eng_noise = "SYNTHETIC JD: Telecommunications infrastructure and postes management."
    out_eng = extract_job_skills(eng_noise, document_id="syn_jd_telecom", language="en")
    jsonschema.validate(instance=out_eng, schema=nlp_output_schema)
    assert out_eng["extracted_skills"] == []


def test_semantic_extraction_from_text_with_mocked_embeddings(
    monkeypatch,
    nlp_output_schema: dict,
):
    """Test semantic extraction pipeline wiring and threshold logic only.

    Uses mocked unit-vector embeddings via monkeypatch (NOT the real all-MiniLM-L6-v2 model).
    """
    taxonomy = load_taxonomy()
    num_skills = len(taxonomy.entries)
    eye = np.eye(num_skills, num_skills, dtype=np.float32)
    ml_idx = next(i for i, e in enumerate(taxonomy.entries) if e.skill_id == "machine_learning")
    other_idx = (ml_idx + 1) % num_skills

    high_sim_vec = np.zeros(num_skills, dtype=np.float32)
    high_sim_vec[ml_idx] = 0.80
    high_sim_vec[other_idx] = float(np.sqrt(1.0 - 0.80**2))

    low_sim_vec = np.zeros(num_skills, dtype=np.float32)
    low_sim_vec[other_idx] = 0.20

    def _fake_encode(query: str) -> tuple[float, ...]:
        if "predictive modeling" in query.lower():
            return tuple(float(x) for x in high_sim_vec)
        return tuple(float(x) for x in low_sim_vec)

    monkeypatch.setattr(emb_mod, "get_taxonomy_embeddings", lambda tax=None: eye)
    monkeypatch.setattr(emb_mod, "encode_single_cached", _fake_encode)

    synthetic_text = "SYNTHETIC RESUME: Core skills: Python, predictive modeling."
    output = extract_resume_skills(synthetic_text, document_id="syn_res_sem")
    jsonschema.validate(instance=output, schema=nlp_output_schema)

    extracted = {item["skill_id"]: item for item in output["extracted_skills"]}
    assert extracted["python"]["match_type"] == "exact"
    assert extracted["machine_learning"]["match_type"] == "semantic"


@pytest.mark.parametrize(
    "plain_sentence",
    [
        "Candidate excels in teamwork",
        "He reacts quickly",
        "Go ahead and review the notes",
        "She leads the project with confidence",
    ],
)
def test_semantic_plain_english_sentences_blocked_with_mocked_embeddings(
    monkeypatch,
    plain_sentence: str,
    nlp_output_schema: dict,
):
    """Regression test (mocked high similarity): plain English sentences must extract NO skills."""
    taxonomy = load_taxonomy()
    num_skills = len(taxonomy.entries)
    eye = np.eye(num_skills, num_skills, dtype=np.float32)
    excel_idx = next(i for i, e in enumerate(taxonomy.entries) if e.skill_id == "excel")
    high_vec = np.zeros(num_skills, dtype=np.float32)
    high_vec[excel_idx] = 0.90
    high_vec[(excel_idx + 1) % num_skills] = float(np.sqrt(1.0 - 0.90**2))

    monkeypatch.setattr(emb_mod, "get_taxonomy_embeddings", lambda tax=None: eye)
    monkeypatch.setattr(
        emb_mod,
        "encode_single_cached",
        lambda q: tuple(float(x) for x in high_vec),
    )

    res_out = extract_resume_skills(plain_sentence, document_id="syn_plain_res")
    jd_out = extract_job_skills(plain_sentence, document_id="syn_plain_jd")
    jsonschema.validate(instance=res_out, schema=nlp_output_schema)
    jsonschema.validate(instance=jd_out, schema=nlp_output_schema)

    assert res_out["extracted_skills"] == []
    assert jd_out["extracted_skills"] == []


def test_clean_span_bounds_and_matched_text_consistency(nlp_output_schema: dict):
    """Verify matched_text strips whitespace/newlines/punctuation and keeps offsets consistent."""
    raw_1 = "  project managers\n\n Participate  "
    c1, s1, e1 = clean_span_bounds(raw_1, 0, len(raw_1))
    assert c1 == "project managers Participate"
    assert raw_1[s1:e1] == "project managers\n\n Participate"

    raw_2 = "Use visualization tool."
    idx2 = raw_2.index("visualization")
    c2, s2, e2 = clean_span_bounds(raw_2, idx2, len(raw_2))
    assert c2 == "visualization tool"
    assert raw_2[s2:e2] == "visualization tool"

    # End-to-end extraction on extra whitespace / surrounding punctuated text
    text = "SYNTHETIC JD: Core skills: (data  visualization.), Python;"
    out = extract_job_skills(text, document_id="syn_jd_clean_span")
    jsonschema.validate(instance=out, schema=nlp_output_schema)
    by_id = {item["skill_id"]: item for item in out["extracted_skills"]}
    assert by_id["data_visualization"]["matched_text"] == "data visualization"
    assert by_id["python"]["matched_text"] == "Python"
    for item in out["extracted_skills"]:
        sliced = text[item["start_char"] : item["end_char"]]
        assert " ".join(sliced.split()) == item["matched_text"]


def test_clean_span_bounds_and_double_space_consistent_across_backends(
    monkeypatch,
    nlp_output_schema: dict,
):
    """Ensure multi-space text and stacked prefixes behave identically in spaCy and regex fallback."""
    text = "SYNTHETIC JD: Core skills: (data  visualization.), Python;"

    # 1. Active backend (e.g., spacy:blank_en / spacy:en_core_web_sm / fallback)
    out_active = extract_job_skills(text, document_id="syn_jd_clean_active")
    jsonschema.validate(instance=out_active, schema=nlp_output_schema)
    by_id_active = {item["skill_id"]: item for item in out_active["extracted_skills"]}
    assert by_id_active["data_visualization"]["matched_text"] == "data visualization"
    assert by_id_active["data_visualization"]["match_type"] == "exact"
    assert by_id_active["python"]["matched_text"] == "Python"

    # 2. Explicit fallback:regex_tokenizer backend
    monkeypatch.setattr(spacy_mod, "get_spacy_nlp", lambda: spacy_mod._FallbackPipeline())
    out_fallback = extract_job_skills(text, document_id="syn_jd_clean_fallback")
    jsonschema.validate(instance=out_fallback, schema=nlp_output_schema)
    by_id_fallback = {item["skill_id"]: item for item in out_fallback["extracted_skills"]}
    assert by_id_fallback["data_visualization"]["matched_text"] == "data visualization"
    assert by_id_fallback["data_visualization"]["match_type"] == "exact"
    assert by_id_fallback["python"]["matched_text"] == "Python"


@pytest.mark.parametrize(
    "bad_project_phrase",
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
def test_generic_modifier_guard_blocks_bad_project_phrases_with_mocked_embeddings(
    monkeypatch,
    bad_project_phrase: str,
    nlp_output_schema: dict,
):
    """Mocked-embedding test: generic 'project ...' phrases must NOT yield project_management."""
    taxonomy = load_taxonomy()
    num_skills = len(taxonomy.entries)
    eye = np.eye(num_skills, num_skills, dtype=np.float32)
    pm_idx = next(i for i, e in enumerate(taxonomy.entries) if e.skill_id == "project_management")
    other_idx = (pm_idx + 1) % num_skills

    # Full phrase gets high similarity (0.75) toward project_management, while
    # standalone non-generic core ("finance") gets low similarity (0.20).
    high_pm_vec = np.zeros(num_skills, dtype=np.float32)
    high_pm_vec[pm_idx] = 0.75
    high_pm_vec[other_idx] = float(np.sqrt(1.0 - 0.75**2))

    low_vec = np.zeros(num_skills, dtype=np.float32)
    low_vec[pm_idx] = 0.20
    low_vec[other_idx] = float(np.sqrt(1.0 - 0.20**2))

    def _fake_encode(query: str) -> tuple[float, ...]:
        q = query.lower()
        if "project" in q:
            return tuple(float(x) for x in high_pm_vec)
        return tuple(float(x) for x in low_vec)

    monkeypatch.setattr(emb_mod, "get_taxonomy_embeddings", lambda tax=None: eye)
    monkeypatch.setattr(emb_mod, "encode_single_cached", _fake_encode)

    out = extract_job_skills(f"SYNTHETIC JD: Responsible for {bad_project_phrase}.", document_id="syn_bad_proj")
    jsonschema.validate(instance=out, schema=nlp_output_schema)
    assert "project_management" not in {item["skill_id"] for item in out["extracted_skills"]}


@pytest.mark.parametrize(
    ("phrase", "expected_skill_id"),
    [
        ("visualization tools", "data_visualization"),
        ("interactive visualizations", "data_visualization"),
        ("statistical methods", "statistics"),
        ("Java Script", "javascript"),
        ("Project & Delivery Management", "project_management"),
        ("project estimation", "project_management"),
    ],
)
def test_legitimate_phrases_keep_matching_with_mocked_embeddings(
    monkeypatch,
    phrase: str,
    expected_skill_id: str,
    nlp_output_schema: dict,
):
    """Mocked-embedding test: legitimate skill phrases pass the generic-modifier / head-noun guard."""
    taxonomy = load_taxonomy()
    num_skills = len(taxonomy.entries)
    eye = np.eye(num_skills, num_skills, dtype=np.float32)
    target_idx = next(i for i, e in enumerate(taxonomy.entries) if e.skill_id == expected_skill_id)
    other_idx = (target_idx + 1) % num_skills

    # Both full phrase and stripped core ("estimation") align cleanly with target_idx
    vec = np.zeros(num_skills, dtype=np.float32)
    vec[target_idx] = 0.75
    vec[other_idx] = float(np.sqrt(1.0 - 0.75**2))

    low_vec = np.zeros(num_skills, dtype=np.float32)
    low_vec[other_idx] = 0.10

    def _fake_encode(query: str) -> tuple[float, ...]:
        q = query.lower()
        if any(tok in q for tok in ("visualiz", "statistic", "java", "script", "management", "estimation")):
            return tuple(float(x) for x in vec)
        return tuple(float(x) for x in low_vec)

    monkeypatch.setattr(emb_mod, "get_taxonomy_embeddings", lambda tax=None: eye)
    monkeypatch.setattr(emb_mod, "encode_single_cached", _fake_encode)

    out = extract_job_skills(f"Skills: {phrase}.", document_id="syn_legit_phrase")
    jsonschema.validate(instance=out, schema=nlp_output_schema)
    assert expected_skill_id in {item["skill_id"] for item in out["extracted_skills"]}


def test_short_tokens_and_nosql_do_not_false_match(nlp_output_schema: dict):
    synthetic_text = (
        "SYNTHETIC JD: Experience with C, R, Go, Java, NoSQL, HTML, XML, YAML, "
        "assets, models, results, details, nodes, and 500 ml containers."
    )
    output = extract_job_skills(synthetic_text, document_id="syn_jd_short")
    jsonschema.validate(instance=output, schema=nlp_output_schema)

    assert output["extracted_skills"] == []
    unmapped_lower = {t.lower() for t in output["unmapped_terms"]}
    assert {"java", "nosql", "go", "html"}.issubset(unmapped_lower)


def test_short_aliases_match_only_on_word_boundaries(nlp_output_schema: dict):
    """Explicit test for Note 3: short aliases (js, ts, ml, dl, node) match as standalone tokens, never inside html/assets."""
    synthetic_text = "SYNTHETIC RESUME: Built HTML assets and models using JS, TS, ML, DL, and Node."
    output = extract_resume_skills(synthetic_text, document_id="syn_res_short_aliases")
    jsonschema.validate(instance=output, schema=nlp_output_schema)

    extracted_by_id = {item["skill_id"]: item for item in output["extracted_skills"]}
    assert set(extracted_by_id.keys()) == {
        "javascript",
        "typescript",
        "machine_learning",
        "deep_learning",
        "node_js",
    }
    assert extracted_by_id["javascript"]["matched_text"] == "JS"
    assert extracted_by_id["typescript"]["matched_text"] == "TS"
    assert extracted_by_id["machine_learning"]["matched_text"] == "ML"
    assert extracted_by_id["deep_learning"]["matched_text"] == "DL"
    assert extracted_by_id["node_js"]["matched_text"] == "Node"
    assert all(item["match_type"] == "alias" for item in extracted_by_id.values())


def test_data_driven_unmapped_terms_detector_without_hardcoded_list(nlp_output_schema: dict):
    """Verify data-driven Pass 4 detects technical tokens not in KNOWN_UNMAPPED_SKILL_TERMS."""
    synthetic_text = "SYNTHETIC JD: Experience with Python, LangChain, BigQuery, GraphQL, and ETL."
    output = extract_job_skills(synthetic_text, document_id="syn_jd_data_driven")
    jsonschema.validate(instance=output, schema=nlp_output_schema)

    extracted_ids = {item["skill_id"] for item in output["extracted_skills"]}
    assert extracted_ids == {"python"}
    unmapped = set(output["unmapped_terms"])
    assert {"LangChain", "BigQuery", "GraphQL", "ETL"}.issubset(unmapped)


def test_embedding_model_and_taxonomy_cache_reused_with_mocked_model(monkeypatch):
    """Test taxonomy embedding cache reuse logic only using a mocked counting model.

    Does NOT load or verify the real all-MiniLM-L6-v2 model.
    """
    calls = {"encode": 0}
    taxonomy = load_taxonomy()

    class _CountingModel:
        def encode(self, texts, **kwargs):
            calls["encode"] += 1
            return np.eye(len(texts), len(taxonomy.entries), dtype=np.float32)

    monkeypatch.setattr(emb_mod, "_EMBEDDING_MODEL", _CountingModel())
    monkeypatch.setattr(emb_mod, "_TAXONOMY_EMBEDDING_CACHE", {})

    first = emb_mod.get_taxonomy_embeddings(taxonomy)
    second = emb_mod.get_taxonomy_embeddings(taxonomy)
    assert first is second
    assert calls["encode"] == 1

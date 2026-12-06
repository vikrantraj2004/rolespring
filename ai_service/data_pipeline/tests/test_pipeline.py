"""End-to-end test on a tiny TEST-ONLY fixture (synthetic strings written to a tmp dir; never part of the dataset)."""
import json

from pipeline.contracts import PIPELINE_ROOT, load_contracts
from pipeline.run import run_pipeline

LONG = "We are looking for a person to join our team and work with the tools that we use every day. " * 3


def _rec(i, title, desc=LONG, **kw):
    r = {"id": f"linkedin_{i}", "title": title, "company": "TestCo", "location": "Test City", "description": desc + str(i),
         "seniority_level": "Associate", "employment_type": "Full-time", "job_function": "IT", "industry": "Software",
         "url": f"https://example.com/jobs/{i}", "posted_at": None, "scraped_at": "2026-05-01",
         "role_family_hint": "backend", "domain_hint": None, "experience_years_hint": None, "remote_hint": False}
    r.update(kw)
    return r


def test_end_to_end(tmp_path):
    rows = [
        _rec(1, "Software Engineer &amp; Python"),                  # kept, entities cleaned
        _rec(1, "Software Engineer &amp; Python"),                  # duplicate id
        _rec(2, "Software Engineer", desc=LONG + "1"),               # distinct text (ids are appended) -> kept
        _rec(3, "HR Manager"),                                       # no category
        _rec(4, "Product Manager", desc="short"),                    # too short
        _rec(5, "Product Manager", scraped_at="garbage"),            # invalid date
        _rec(6, "Data Analyst", seniority_level="Not Applicable"),   # kept
        _rec(7, "Analyst - Data Analytics - Financial Research"),    # ambiguous
        _rec(8, "", desc=LONG),                                      # missing title
        _rec(9, "Machine Learning Engineer", seniority_level="Brand New Level"),
        _rec(10, "Data Analyst"),                                    # same company + same description as id 6 below
    ]
    rows[-1]["description"] = rows[6 - 1]["description"]               # force identical text -> duplicate_content
    raw = tmp_path / "raw.json"
    raw.write_text(json.dumps(rows), encoding="utf-8")
    rep = run_pipeline(raw, tmp_path / "out", PIPELINE_ROOT / "config" / "pipeline_config.json")
    c = rep["counts"]
    assert c["collected"] == 11 and c["collected"] == c["processed"] + c["excluded"]
    assert c["excluded_by_reason"] == {"ambiguous_category_conflict": 1, "description_too_short": 1,
                                       "duplicate_content": 1, "duplicate_id": 1, "invalid_collected_at": 1,
                                       "missing_required_field": 1, "no_category_match": 1}
    jobs = [json.loads(line) for line in open(tmp_path / "out" / "jobs_clean.jsonl", encoding="utf-8")]
    assert [j["job_id"] for j in jobs] == ["linkedin_1", "linkedin_2", "linkedin_6", "linkedin_9"]
    assert jobs[0]["title"] == "Software Engineer & Python" and "python" in jobs[0]["required_skills"]
    assert jobs[0]["original_job_id"] == "1" and jobs[0]["experience_level"] == "junior"
    assert jobs[3]["experience_level"] == "unknown"                  # unmapped label never invented
    contracts = load_contracts()
    assert all(contracts.validate_job_record(j) == [] for j in jobs)
    ex = [json.loads(line) for line in open(tmp_path / "out" / "excluded_records.jsonl", encoding="utf-8")]
    assert len(ex) == 7 and all("source_record" in e and e["reason"] for e in ex)


def test_invalid_record_is_reported_by_contract_validator():
    contracts = load_contracts()
    bad = {"job_id": "x", "career_category_id": "astronaut", "required_skills": ["cobol"]}
    problems = contracts.validate_job_record(bad)
    assert any("astronaut" in p for p in problems) and any("cobol" in p for p in problems)


def test_bad_raw_file_raises(tmp_path):
    import pytest
    p = tmp_path / "bad.json"
    p.write_text('{"not": "a list"}')
    with pytest.raises(ValueError):
        run_pipeline(p, tmp_path / "o", PIPELINE_ROOT / "config" / "pipeline_config.json")

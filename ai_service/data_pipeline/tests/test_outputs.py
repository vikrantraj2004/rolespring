"""Validation of the REAL generated outputs (skipped if the pipeline has not been run)."""
import hashlib
import json

import pandas as pd
import pytest

from pipeline.contracts import PIPELINE_ROOT, load_contracts
from pipeline.run import run_pipeline

OUT = PIPELINE_ROOT / "outputs"
pytestmark = pytest.mark.skipif(not (OUT / "jobs_clean.jsonl").exists(), reason="run `python -m pipeline.run` first")


def _jsonl(path):
    return [json.loads(line) for line in open(path, encoding="utf-8")]


def test_every_clean_record_is_schema_valid_and_canonical():
    contracts = load_contracts()
    jobs = _jsonl(OUT / "jobs_clean.jsonl")
    assert jobs
    bad = [(j["job_id"], p) for j in jobs if (p := contracts.validate_job_record(j))]
    assert bad == []
    assert len({j["job_id"] for j in jobs}) == len(jobs)
    assert {j["career_category_id"] for j in jobs} <= set(contracts.category_ids)
    assert contracts.consistency_problems() == []


def test_counts_reconcile_across_files():
    rep = json.load(open(OUT / "data_quality_report.json", encoding="utf-8"))
    jobs, meta, ex = (_jsonl(OUT / f) for f in ("jobs_clean.jsonl", "jobs_clean_metadata.jsonl", "excluded_records.jsonl"))
    c = rep["counts"]
    assert (len(jobs), len(ex)) == (c["processed"], c["excluded"]) and c["collected"] == len(jobs) + len(ex)
    assert [m["job_id"] for m in meta] == [j["job_id"] for j in jobs]
    assert sum(c["excluded_by_reason"].values()) == len(ex)
    assert rep["schema_validation"]["all_clean_records_valid"] is True


def test_raw_data_untouched():
    rep = json.load(open(OUT / "data_quality_report.json", encoding="utf-8"))
    sha = hashlib.sha256((PIPELINE_ROOT / "raw" / "scraped_jobs.json").read_bytes()).hexdigest()
    assert sha == rep["source"]["sha256"]


def test_loadable_for_member3_training():
    df = pd.read_json(OUT / "jobs_clean.jsonl", lines=True)
    assert {"title", "description", "career_category_id"} <= set(df.columns)
    assert df.career_category_id.notna().all() and df.description.str.len().min() >= 50
    text = (df.title + ". " + df.description).tolist()
    assert len(text) == len(df.career_category_id)


def test_pipeline_is_deterministic(tmp_path):
    run_pipeline(PIPELINE_ROOT / "raw" / "scraped_jobs.json", tmp_path, PIPELINE_ROOT / "config" / "pipeline_config.json")
    for f in ("jobs_clean.jsonl", "jobs_clean_metadata.jsonl", "excluded_records.jsonl", "data_quality_report.json"):
        assert (tmp_path / f).read_bytes() == (OUT / f).read_bytes(), f

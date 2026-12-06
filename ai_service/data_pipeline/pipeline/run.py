"""End-to-end, reproducible preprocessing: raw scraped JSON -> schema-valid jobs_clean.jsonl.

CLI:  python -m pipeline.run [--raw PATH] [--out DIR] [--config PATH] [--shared DIR] [--no-eda]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import statistics
from collections import Counter
from pathlib import Path
from typing import Any

from .cleaning import (clean_text, clean_title, dedup_key_text, detect_language, map_experience_level,
                       parse_iso_date, valid_http_url)
from .contracts import DEFAULT_SHARED_DIR, PIPELINE_ROOT, Contracts, load_contracts, load_json
from .labeling import CONFLICT, LABELLED, CategoryLabeler
from .skills import SkillMatcher

LABEL_METHOD = "title_keyword_rules_v1"
LICENCE_NOTE = (
    "Licence/usage terms for scraped_jobs.json were NOT supplied with the file and cannot be verified from it. "
    "Records are LinkedIn postings scraped by the project team; descriptions are the employers' text. "
    "Confirm scraping/redistribution permission before publishing the dataset outside the project."
)


class RecordError(Exception):
    """A raw record that cannot become a valid job record (reason is the exclusion code)."""

    def __init__(self, reason: str, detail: str = ""):
        super().__init__(reason)
        self.reason, self.detail = reason, detail


def sha256_of(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _is_missing(v: Any) -> bool:
    return v is None or (isinstance(v, str) and not v.strip()) or v == []


def normalize_record(raw: dict, cfg: dict, labeler: CategoryLabeler, matcher: SkillMatcher,
                     contracts: Contracts) -> tuple[dict, dict]:
    """Convert one raw record to (job_record, metadata_record) or raise RecordError.

    job_record follows job_record.schema.json exactly; metadata_record carries the useful
    source fields the closed schema cannot hold (keyed by the same job_id)."""
    raw_id = str(raw.get("id") or "").strip()
    title = clean_title(raw.get("title"))
    description = clean_text(raw.get("description"))
    for name, val in (("id", raw_id), ("title", title), ("description", description)):
        if not val:
            raise RecordError("missing_required_field", name)
    if len(description) < cfg["min_description_chars"]:
        raise RecordError("description_too_short", f"{len(description)} chars")
    collected_at = parse_iso_date(raw.get("scraped_at"))
    if collected_at is None:
        raise RecordError("invalid_collected_at", repr(raw.get("scraped_at")))

    label = labeler.label(title)
    if label.status != LABELLED:
        code = "ambiguous_category_conflict" if label.status == CONFLICT else "no_category_match"
        raise RecordError(code, ",".join(label.candidates) + (f" suppressed:{','.join(label.suppressed)}" if label.suppressed else ""))

    lang_cfg = cfg["language_detection"]
    language = detect_language(description, lang_cfg["min_tokens"], lang_cfg["min_stopword_ratio"],
                               lang_cfg["undetermined_tag"])
    experience, mapped = map_experience_level(raw.get("seniority_level"), cfg["experience_level_map"])
    skill_counts = matcher.extract(title + "\n" + description)
    prefix = cfg["source_name"] + "_"

    job = {
        "job_id": raw_id,
        "source": cfg["source_name"],
        "original_job_id": raw_id[len(prefix):] if raw_id.startswith(prefix) else raw_id,
        "title": title,
        "description": description,
        "career_category_id": label.category,
        "required_skills": sorted(skill_counts),
        "experience_level": experience,
        "language": language,
        "collected_at": collected_at,
        "source_url": valid_http_url(raw.get("url")),
        "company": clean_title(raw.get("company")) or None,
        "location": clean_title(raw.get("location")) or None,
        "employment_type": clean_title(raw.get("employment_type")) or None,
    }
    meta = {
        "job_id": raw_id,
        "dataset_version": cfg["dataset_version"],
        "source_seniority_level": raw.get("seniority_level"),
        "experience_level_was_mapped": mapped,
        "source_job_function": raw.get("job_function"),
        "source_industry": raw.get("industry"),
        "source_role_family_hint": raw.get("role_family_hint"),
        "source_remote_hint": raw.get("remote_hint"),
        "label_method": LABEL_METHOD,
        "label_rule_hits": label.rule_hits,
        "skill_mentions": skill_counts,
        "description_chars": len(description),
        "description_words": len(description.split()),
    }
    return job, meta


def _excluded(raw: dict, reason: str, detail: str = "", kept_job_id: str | None = None) -> dict:
    rec = {"job_id": raw.get("id"), "reason": reason, "detail": detail}
    if kept_job_id:
        rec["kept_job_id"] = kept_job_id
    rec["source_record"] = raw
    return rec


def run_pipeline(raw_path: str | Path, out_dir: str | Path, config_path: str | Path,
                 shared_dir: str | Path = DEFAULT_SHARED_DIR) -> dict:
    """Run the full pipeline and write all non-EDA outputs. Returns the quality-report dict.

    Outputs in out_dir: jobs_clean.jsonl, jobs_clean_metadata.jsonl, excluded_records.jsonl,
    data_quality_report.json. Deterministic: same inputs => byte-identical outputs."""
    raw_path, out_dir, config_path = Path(raw_path), Path(out_dir), Path(config_path)
    out_dir.mkdir(parents=True, exist_ok=True)
    cfg = load_json(config_path)
    contracts = load_contracts(shared_dir)
    labeler = CategoryLabeler(cfg["category_rules"], cfg.get("category_precedence_overrides"),
                              cfg.get("category_suppression_patterns"))
    matcher = SkillMatcher(contracts.taxonomy, cfg["skill_matching"])
    raw_rows = load_json(raw_path)
    if not isinstance(raw_rows, list) or not all(isinstance(r, dict) for r in raw_rows):
        raise ValueError(f"{raw_path} must contain a JSON array of objects")

    jobs, metas, excluded = [], [], []
    seen_ids: dict[str, str] = {}
    seen_content: dict[tuple, str] = {}
    schema_failures = 0

    for raw in raw_rows:
        rid = str(raw.get("id") or "").strip()
        if rid and rid in seen_ids:
            excluded.append(_excluded(raw, "duplicate_id", "same id as an earlier record", seen_ids[rid]))
            continue
        # Pre-checks needed to build the content key; failures are reported by normalize_record below.
        key = (dedup_key_text(clean_title(raw.get("company"))), dedup_key_text(clean_text(raw.get("description"))))
        if key[1] and key in seen_content:
            excluded.append(_excluded(raw, "duplicate_content",
                                      "same company and full description as an earlier record",
                                      seen_content[key]))
            if rid:
                seen_ids.setdefault(rid, seen_content[key])
            continue
        try:
            job, meta = normalize_record(raw, cfg, labeler, matcher, contracts)
        except RecordError as err:
            excluded.append(_excluded(raw, err.reason, err.detail))
            if rid:
                seen_ids.setdefault(rid, rid)
            if key[1]:
                seen_content.setdefault(key, rid)
            continue
        problems = contracts.validate_job_record(job)
        if problems:
            schema_failures += 1
            excluded.append(_excluded(raw, "schema_validation_failed", "; ".join(problems)))
            continue
        seen_ids[rid] = rid
        seen_content[key] = rid
        jobs.append(job)
        metas.append(meta)

    _write_jsonl(out_dir / "jobs_clean.jsonl", jobs)
    _write_jsonl(out_dir / "jobs_clean_metadata.jsonl", metas)
    _write_jsonl(out_dir / "excluded_records.jsonl", excluded)

    report = build_quality_report(raw_path, config_path, cfg, contracts, raw_rows, jobs, metas, excluded,
                                  schema_failures)
    with open(out_dir / "data_quality_report.json", "w", encoding="utf-8") as fh:
        json.dump(report, fh, indent=2, ensure_ascii=False)
        fh.write("\n")
    return report


def _write_jsonl(path: Path, rows: list[dict]) -> None:
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        for r in rows:
            fh.write(json.dumps(r, ensure_ascii=False) + "\n")


def _probe_counts(jobs: list[dict], terms: list[str]) -> dict[str, int]:
    import re
    out = {}
    for t in terms:
        rx = re.compile(r"(?<![A-Za-z0-9_])" + re.escape(t) + r"(?![A-Za-z0-9_+#])", re.IGNORECASE)
        out[t] = sum(1 for j in jobs if rx.search(j["title"] + "\n" + j["description"]))
    return dict(sorted(out.items(), key=lambda kv: (-kv[1], kv[0])))


def build_quality_report(raw_path, config_path, cfg, contracts, raw_rows, jobs, metas, excluded,
                         schema_failures) -> dict:
    n_raw, n_ok, n_ex = len(raw_rows), len(jobs), len(excluded)
    reasons = Counter(e["reason"] for e in excluded)
    assert n_raw == n_ok + n_ex, "funnel mismatch: every raw record must be processed or excluded"
    fields = sorted({k for r in raw_rows for k in r})
    missing = {f: {"missing": sum(_is_missing(r.get(f)) for r in raw_rows)} for f in fields}
    for f in missing:
        missing[f]["pct"] = round(100 * missing[f]["missing"] / n_raw, 2)
    all_missing = [f for f in fields if missing[f]["missing"] == n_raw]
    id_dups = Counter(str(r.get("id")) for r in raw_rows)
    cat_counts = Counter(j["career_category_id"] for j in jobs)
    chars = [m["description_chars"] for m in metas]
    skill_totals = Counter(s for j in jobs for s in j["required_skills"])
    probes = _probe_counts(jobs, cfg["taxonomy_gap_probe_terms"])
    ex_nomatch_hint = Counter(
        (e["source_record"].get("role_family_hint")) for e in excluded if e["reason"] == "no_category_match")
    n_ge1 = sum(1 for j in jobs if j["required_skills"])
    sorted_counts = sorted(cat_counts.values())
    return {
        "dataset_version": cfg["dataset_version"],
        "source": {
            "file": Path(raw_path).name, "sha256": sha256_of(Path(raw_path)), "bytes": Path(raw_path).stat().st_size,
            "platform": "LinkedIn job postings (scraped by the project team)",
            "scraped_at_values": dict(sorted(Counter(str(r.get("scraped_at")) for r in raw_rows).items())),
            "licence_note": LICENCE_NOTE,
        },
        "config": {"path": str(Path(config_path).name), "sha256": sha256_of(Path(config_path))},
        "contracts_check": {"consistency_problems": contracts.consistency_problems(),
                            "taxonomy_skills": len(contracts.taxonomy), "categories": len(contracts.category_ids)},
        "counts": {"collected": n_raw, "processed": n_ok, "excluded": n_ex,
                   "excluded_by_reason": dict(sorted(reasons.items()))},
        "raw_missingness": missing,
        "raw_fields_entirely_empty": all_missing,
        "duplicates": {
            "raw_ids_appearing_more_than_once": sum(1 for v in id_dups.values() if v > 1),
            "removed_duplicate_id": reasons.get("duplicate_id", 0),
            "removed_duplicate_content": reasons.get("duplicate_content", 0),
            "rule": "duplicate_id: same id; duplicate_content: same company + full description (case/whitespace-insensitive); first occurrence kept",
        },
        "schema_validation": {"records_checked": n_ok, "records_failed": schema_failures,
                              "all_clean_records_valid": schema_failures == 0},
        "label_policy": {
            "method": LABEL_METHOD,
            "description": "Career category derived from the cleaned job title with keyword rules; a record is labelled only if exactly one category remains after precedence overrides. 'role_family_hint' from the source is NOT used as a label.",
            "labels_are_weak": True,
        },
        "category_distribution": dict(sorted(cat_counts.items(), key=lambda kv: -kv[1])),
        "categories_with_zero_records": [c for c in contracts.category_ids if c not in cat_counts],
        "class_imbalance": {
            "majority_to_minority_ratio": round(sorted_counts[-1] / sorted_counts[0], 2) if sorted_counts else None,
            "categories_under_30_records": sorted(c for c, n in cat_counts.items() if n < 30),
        },
        "experience_level_distribution": dict(sorted(Counter(j["experience_level"] for j in jobs).items())),
        "language_distribution": dict(sorted(Counter(j["language"] for j in jobs).items())),
        "description_chars": ({"min": min(chars), "median": statistics.median(chars), "max": max(chars)} if chars else {}),
        "skills": {
            "records_with_at_least_one_taxonomy_skill": n_ge1,
            "pct_records_with_at_least_one_taxonomy_skill": round(100 * n_ge1 / n_ok, 2) if n_ok else 0,
            "mean_skills_per_record": round(sum(len(j["required_skills"]) for j in jobs) / n_ok, 3) if n_ok else 0,
            "records_per_skill": dict(sorted(skill_totals.items(), key=lambda kv: -kv[1])),
            "skill_source": "mention matching of taxonomy terms in title+description (not a parsed 'requirements' section)",
        },
        "excluded_no_category_match_by_source_hint": dict(sorted(ex_nomatch_hint.items(), key=lambda kv: -kv[1])),
        "taxonomy_gap_probe_counts": {"note": "Frequency evidence only. Probe terms are NOT canonical IDs and no IDs were created.",
                                      "records_mentioning_term": probes, "records_total": n_ok},
        "report_to_integration_lead": [
            "skills_taxonomy.json has 16 skills; see taxonomy_gap_probe_counts for frequently mentioned terms it lacks (e.g. java, aws, docker). required_skills is therefore sparse.",
            "career_categories.json has 7 categories; many roles in the source (HR, sales, marketing, legal, operations, data/DevOps engineering, QA) have no matching category and were excluded as no_category_match (kept in excluded_records.jsonl).",
            "Category enum is hardcoded in job_record.schema.json and prediction_output.schema.json; adding a category needs coordinated contract edits.",
            "job_record.schema.json is closed (additionalProperties:false); extra source fields are provided in jobs_clean_metadata.jsonl instead.",
            "No skill-demand source or semantic-relation data exists in this dataset.",
        ],
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="CareerAI data pipeline")
    ap.add_argument("--raw", default=str(PIPELINE_ROOT / "raw" / "scraped_jobs.json"))
    ap.add_argument("--out", default=str(PIPELINE_ROOT / "outputs"))
    ap.add_argument("--config", default=str(PIPELINE_ROOT / "config" / "pipeline_config.json"))
    ap.add_argument("--shared", default=str(DEFAULT_SHARED_DIR))
    ap.add_argument("--no-eda", action="store_true", help="skip EDA figures/report")
    args = ap.parse_args(argv)
    report = run_pipeline(args.raw, args.out, args.config, args.shared)
    c = report["counts"]
    print(f"collected={c['collected']} processed={c['processed']} excluded={c['excluded']} {c['excluded_by_reason']}")
    if not args.no_eda:
        from .eda import run_eda
        run_eda(args.out)
        print("EDA written to", Path(args.out) / "eda_report.md")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

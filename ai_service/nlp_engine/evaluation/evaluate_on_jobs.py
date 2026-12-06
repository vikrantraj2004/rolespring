"""Evaluate CareerAI's NLP job-description skill extractor on a JSONL job dataset.

Features:
- Reads normalized job records from a CLI-provided JSONL path without copying or
  modifying the dataset.
- Deterministically splits records 50/50 by SHA-256 hash of ``job_id`` into
  ``dev`` and ``held_out`` halves.
- Evaluates ``allow_semantic=True`` and ``allow_semantic=False`` side by side
  (coverage, weak-label agreement, ``only_nlp_engine``, counts per ``match_type``).
- Exports ``evaluation/semantic_review_latest.csv`` by default for semantic-derived
  matches (override via ``--output-semantic-csv``) so human labels in
  ``evaluation/semantic_review.csv`` are never overwritten.
- Writes real numbers to ``evaluation/evaluation_report.md``.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import platform
import random
import statistics
import sys
import time
from collections import Counter
from pathlib import Path
from typing import Any

_REPO_ROOT = Path(__file__).resolve().parents[3]
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from ai_service.nlp_engine import PIPELINE_VERSION, extract_job_skills
from ai_service.nlp_engine.config import KNOWN_UNMAPPED_SKILL_TERMS
from ai_service.nlp_engine.extractor.embeddings import get_active_embedding_backend
from ai_service.nlp_engine.extractor.spacy_pipeline import get_active_spacy_model_name
from ai_service.nlp_engine.normalization.normalizer import normalize_skill_internal
from ai_service.nlp_engine.normalization.taxonomy import normalize_surface

DEFAULT_REPORT_PATH = Path(__file__).resolve().parent / "evaluation_report.md"
DEFAULT_SEMANTIC_CSV_PATH = Path(__file__).resolve().parent / "semantic_review_latest.csv"


def assign_split(job_id: str) -> str:
    """Deterministic 50/50 split by SHA-256 hash of ``job_id``."""
    digest = hashlib.sha256(job_id.encode("utf-8")).hexdigest()
    return "dev" if (int(digest, 16) % 2 == 0) else "held_out"


def _jaccard(a: set[str], b: set[str]) -> float:
    union = a | b
    if not union:
        return 1.0
    return len(a & b) / len(union)


def _truncate(text: str, max_len: int = 180) -> str:
    clean = " ".join(text.split())
    if len(clean) <= max_len:
        return clean
    return clean[: max_len - 3].rstrip() + "..."


def _evaluate_split(
    records: list[dict[str, Any]],
    *,
    allow_semantic: bool,
    seed: int = 42,
    sample_size: int = 10,
) -> dict[str, Any]:
    total = len(records)
    records_with_skills = 0
    jaccards_all: list[float] = []
    jaccards_nonempty_union: list[float] = []

    both_instances = 0
    only_nlp_instances = 0
    only_dataset_instances = 0

    only_nlp_by_skill: Counter[str] = Counter()
    only_dataset_by_skill: Counter[str] = Counter()
    unmapped_doc_counter: Counter[str] = Counter()
    unmapped_surface_examples: dict[str, str] = {}

    match_type_counts: Counter[str] = Counter()
    match_type_confidences: dict[str, list[float]] = {
        "exact": [],
        "alias": [],
        "semantic": [],
    }
    internal_alias_counts: Counter[str] = Counter()
    semantic_rows: list[dict[str, Any]] = []
    fuzzy_rows: list[dict[str, Any]] = []
    per_record_results: list[dict[str, Any]] = []

    for rec in records:
        job_id = str(rec.get("job_id", ""))
        title = str(rec.get("title", "")).strip()
        description = str(rec.get("description", "")).strip()
        language = str(rec.get("language") or "en").strip() or "en"
        combined_text = f"{title}. {description}" if title else description

        nlp_out = extract_job_skills(
            combined_text,
            document_id=job_id or "unknown_job",
            language=language,
            allow_semantic=allow_semantic,
        )
        extracted = nlp_out["extracted_skills"]
        nlp_skill_ids = {item["skill_id"] for item in extracted}
        dataset_skill_ids = set(rec.get("required_skills") or [])

        if extracted:
            records_with_skills += 1

        j_val = _jaccard(nlp_skill_ids, dataset_skill_ids)
        jaccards_all.append(j_val)
        if nlp_skill_ids or dataset_skill_ids:
            jaccards_nonempty_union.append(j_val)

        both_set = nlp_skill_ids & dataset_skill_ids
        only_nlp_set = nlp_skill_ids - dataset_skill_ids
        only_ds_set = dataset_skill_ids - nlp_skill_ids

        both_instances += len(both_set)
        only_nlp_instances += len(only_nlp_set)
        only_dataset_instances += len(only_ds_set)

        for sid in only_nlp_set:
            only_nlp_by_skill[sid] += 1
        for sid in only_ds_set:
            only_dataset_by_skill[sid] += 1

        for item in extracted:
            mtype = item["match_type"]
            match_type_counts[mtype] += 1
            match_type_confidences.setdefault(mtype, []).append(float(item["confidence"]))

            if mtype == "alias":
                norm_res = normalize_skill_internal(
                    item["matched_text"],
                    allow_fuzzy=True,
                    allow_semantic=False,
                )
                internal_m = norm_res.internal_method if norm_res is not None else "alias"
                internal_alias_counts[internal_m] += 1
                if internal_m == "fuzzy":
                    fuzzy_rows.append(
                        {
                            "job_id": job_id,
                            "skill_id": item["skill_id"],
                            "matched_text": item["matched_text"],
                            "confidence": item["confidence"],
                            "evidence": _truncate(item["evidence"], 180),
                        }
                    )
            elif mtype == "semantic":
                semantic_rows.append(
                    {
                        "job_id": job_id,
                        "skill_id": item["skill_id"],
                        "matched_text": item["matched_text"],
                        "confidence": item["confidence"],
                        "evidence": _truncate(item["evidence"], 180),
                    }
                )

        seen_unmapped_in_doc: set[str] = set()
        for term in nlp_out["unmapped_terms"]:
            norm = normalize_surface(term)
            if norm not in seen_unmapped_in_doc:
                seen_unmapped_in_doc.add(norm)
                unmapped_doc_counter[norm] += 1
                unmapped_surface_examples.setdefault(norm, term)

        per_record_results.append(
            {
                "job_id": job_id,
                "title": title,
                "career_category_id": rec.get("career_category_id", ""),
                "location": rec.get("location"),
                "dataset_required_skills": sorted(dataset_skill_ids),
                "extracted_skills": extracted,
                "unmapped_terms": nlp_out["unmapped_terms"],
                "jaccard": j_val,
            }
        )

    match_type_stats: dict[str, dict[str, Any]] = {}
    for mtype in ("exact", "alias", "semantic"):
        confs = match_type_confidences.get(mtype, [])
        match_type_stats[mtype] = {
            "count": int(match_type_counts.get(mtype, 0)),
            "mean_confidence": round(statistics.mean(confs), 4) if confs else None,
        }

    top_30_unmapped: list[dict[str, Any]] = []
    for norm_term, doc_count in unmapped_doc_counter.most_common(30):
        source_tag = (
            "KNOWN_UNMAPPED_SKILL_TERMS"
            if norm_term in KNOWN_UNMAPPED_SKILL_TERMS
            else "data_driven_detector"
        )
        top_30_unmapped.append(
            {
                "term": unmapped_surface_examples[norm_term],
                "normalized": norm_term,
                "doc_count": doc_count,
                "doc_share_pct": round((doc_count / total) * 100.0, 2) if total else 0.0,
                "discovery_source": source_tag,
            }
        )

    rng = random.Random(seed)
    sampled_records = rng.sample(
        per_record_results,
        k=min(sample_size, len(per_record_results)),
    )

    return {
        "total_records": total,
        "coverage_count": records_with_skills,
        "coverage_pct": round((records_with_skills / total) * 100.0, 2) if total else 0.0,
        "mean_jaccard_all": round(statistics.mean(jaccards_all), 4) if jaccards_all else 0.0,
        "median_jaccard_all": round(statistics.median(jaccards_all), 4) if jaccards_all else 0.0,
        "mean_jaccard_nonempty_union": (
            round(statistics.mean(jaccards_nonempty_union), 4)
            if jaccards_nonempty_union
            else 0.0
        ),
        "nonempty_union_count": len(jaccards_nonempty_union),
        "both_instances": both_instances,
        "only_nlp_engine_instances": only_nlp_instances,
        "only_dataset_instances": only_dataset_instances,
        "only_nlp_by_skill": dict(only_nlp_by_skill.most_common()),
        "only_dataset_by_skill": dict(only_dataset_by_skill.most_common()),
        "match_type_stats": match_type_stats,
        "internal_alias_breakdown": {
            "exact_alias": int(internal_alias_counts.get("alias", 0)),
            "fuzzy_derived": int(internal_alias_counts.get("fuzzy", 0)),
        },
        "fuzzy_rows": fuzzy_rows,
        "semantic_rows": semantic_rows,
        "top_30_unmapped": top_30_unmapped,
        "manual_review_sample": sampled_records,
    }


def evaluate_dataset(
    jsonl_path: Path,
    *,
    seed: int = 42,
    sample_size: int = 10,
    report_path: Path = DEFAULT_REPORT_PATH,
    semantic_csv_path: Path = DEFAULT_SEMANTIC_CSV_PATH,
) -> dict[str, Any]:
    """Run dev/held-out evaluation for allow_semantic=True/False and write artifacts."""
    if not jsonl_path.exists():
        raise FileNotFoundError(f"Dataset file not found: {jsonl_path}")

    records: list[dict[str, Any]] = []
    with jsonl_path.open("r", encoding="utf-8") as fh:
        for line_no, raw_line in enumerate(fh, start=1):
            stripped = raw_line.strip()
            if not stripped:
                continue
            try:
                records.append(json.loads(stripped))
            except json.JSONDecodeError as exc:
                raise ValueError(f"Invalid JSON on line {line_no} of {jsonl_path}: {exc}") from exc

    if not records:
        raise ValueError(f"No records found in {jsonl_path}")

    dev_records = [r for r in records if assign_split(str(r.get("job_id", ""))) == "dev"]
    held_out_records = [r for r in records if assign_split(str(r.get("job_id", ""))) == "held_out"]

    t_start = time.time()
    held_out_sem_true = _evaluate_split(
        held_out_records, allow_semantic=True, seed=seed, sample_size=sample_size
    )
    held_out_sem_false = _evaluate_split(
        held_out_records, allow_semantic=False, seed=seed, sample_size=sample_size
    )
    dev_sem_true = _evaluate_split(
        dev_records, allow_semantic=True, seed=seed, sample_size=sample_size
    )
    dev_sem_false = _evaluate_split(
        dev_records, allow_semantic=False, seed=seed, sample_size=sample_size
    )
    elapsed_s = round(time.time() - t_start, 2)

    # Export all semantic-derived matches across dev + held_out for human review
    all_semantic_rows = [*dev_sem_true["semantic_rows"], *held_out_sem_true["semantic_rows"]]
    semantic_csv_path.parent.mkdir(parents=True, exist_ok=True)
    with semantic_csv_path.open("w", encoding="utf-8", newline="") as csv_fh:
        writer = csv.DictWriter(
            csv_fh,
            fieldnames=[
                "job_id",
                "skill_id",
                "matched_text",
                "confidence",
                "evidence",
                "reviewer_label",
                "reviewer_note",
            ],
        )
        writer.writeheader()
        for row in all_semantic_rows:
            writer.writerow(
                {
                    "job_id": row["job_id"],
                    "skill_id": row["skill_id"],
                    "matched_text": row["matched_text"],
                    "confidence": row["confidence"],
                    "evidence": _truncate(row["evidence"], 180),
                    "reviewer_label": "",
                    "reviewer_note": "",
                }
            )

    summary = {
        "dataset_path": str(jsonl_path),
        "total_records": len(records),
        "dev_records": len(dev_records),
        "held_out_records": len(held_out_records),
        "elapsed_seconds": elapsed_s,
        "seed": seed,
        "environment": {
            "os": f"{platform.system()} {platform.release()}",
            "python": platform.python_version(),
            "embedding_backend": get_active_embedding_backend(),
            "tokenizer_backend": get_active_spacy_model_name(),
            "pipeline_version": PIPELINE_VERSION,
        },
        "held_out": {
            "allow_semantic_true": held_out_sem_true,
            "allow_semantic_false": held_out_sem_false,
        },
        "dev": {
            "allow_semantic_true": dev_sem_true,
            "allow_semantic_false": dev_sem_false,
        },
        "semantic_review_csv_path": str(semantic_csv_path),
        "semantic_review_row_count": len(all_semantic_rows),
    }

    report_md = _render_markdown_report(summary)
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(report_md, encoding="utf-8")
    return summary


def _fmt_mean_conf(mstat: dict[str, Any]) -> str:
    mc = mstat["mean_confidence"]
    return f"{mstat['count']} (mean conf `{mc}`)" if mc is not None else f"{mstat['count']} (`N/A`)"


def _render_markdown_report(summary: dict[str, Any]) -> str:
    env = summary["environment"]
    ho_t = summary["held_out"]["allow_semantic_true"]
    ho_f = summary["held_out"]["allow_semantic_false"]
    dv_t = summary["dev"]["allow_semantic_true"]
    dv_f = summary["dev"]["allow_semantic_false"]

    lines: list[str] = [
        "# CareerAI NLP Engine — Real-Dataset Evaluation Report",
        "",
        "## 1. Environment, Split & Dataset Caveats",
        "",
        f"- **OS:** {env['os']}",
        f"- **Python:** {env['python']}",
        f"- **Embedding Backend:** `{env['embedding_backend']}`",
        f"- **Tokenizer Backend:** `{env['tokenizer_backend']}`",
        f"- **Pipeline Version:** `{env['pipeline_version']}`",
        f"- **Dataset Evaluated (external CLI path, unmodified):** `{summary['dataset_path']}`",
        f"- **Deterministic 50/50 Hash Split (`sha256(job_id) % 2`):** `dev={summary['dev_records']}`, `held_out={summary['held_out_records']}` (total `{summary['total_records']}`)",
        f"- **Total Runtime (both `allow_semantic=True` and `allow_semantic=False` across all {summary['total_records']} records):** `{summary['elapsed_seconds']} s`",
        f"- **Semantic Review Export:** `{summary['semantic_review_csv_path']}` (`{summary['semantic_review_row_count']}` rows; `reviewer_label` and `reviewer_note` left empty for human labelling)",
        "",
        "> **Honest Evaluation & Split Caveats:**",
        "> - **Evaluation Backend Caveat:** These numbers were computed on Windows using `fallback:tfidf_word_char_cosine` (`torch` DLLs blocked on this host), so **the real `all-MiniLM-L6-v2` semantic path has not yet been reviewed on real data** under the new generic-modifier / head-noun guards. Run `evaluate_on_jobs.py` and `diagnose_semantic.py` on Colab and label `semantic_review.csv` before drawing conclusions about real MiniLM semantic quality.",
        "> - **Split History:** Earlier fuzzy-matching and plain-English semantic guards were tuned after inspecting errors on all `906` records. For this evaluation, the dataset is split deterministically into `dev` and `held_out` halves; generic-modifier / head-noun guards were designed without inspecting `held_out`, and final metrics below are reported on **`held_out`**.",
        "> - **Weak-Label Caveat:** Agreement is measured between two dictionary/rule-based methods (`nlp_engine` and the dataset's dictionary-matched `required_skills`), **not** human labels; it is **not** accuracy and does **not** prove correctness.",
        "> - **Dataset Scope:** Consists exclusively of LinkedIn postings and is heavily weighted toward India-based jobs.",
        "",
        f"## 2. Held-Out Split Side-by-Side Comparison (`held_out`, n={ho_t['total_records']})",
        "",
        "| Metric | `allow_semantic=True` | `allow_semantic=False` |",
        "| --- | --- | --- |",
        f"| Coverage (`>= 1` extracted skill) | `{ho_t['coverage_count']} / {ho_t['total_records']}` (`{ho_t['coverage_pct']}%`) | `{ho_f['coverage_count']} / {ho_f['total_records']}` (`{ho_f['coverage_pct']}%`) |",
        f"| Mean per-record Jaccard agreement (all) | `{ho_t['mean_jaccard_all']}` | `{ho_f['mean_jaccard_all']}` |",
        f"| Median per-record Jaccard agreement (all) | `{ho_t['median_jaccard_all']}` | `{ho_f['median_jaccard_all']}` |",
        f"| Mean Jaccard (non-empty union) | `{ho_t['mean_jaccard_nonempty_union']}` (`{ho_t['nonempty_union_count']}` recs) | `{ho_f['mean_jaccard_nonempty_union']}` (`{ho_f['nonempty_union_count']}` recs) |",
        f"| Skill instances in **both** (`nlp_engine` ∩ dataset) | `{ho_t['both_instances']}` | `{ho_f['both_instances']}` |",
        f"| Skill instances **only in `nlp_engine`** | `{ho_t['only_nlp_engine_instances']}` | `{ho_f['only_nlp_engine_instances']}` |",
        f"| Skill instances **only in dataset** | `{ho_t['only_dataset_instances']}` | `{ho_f['only_dataset_instances']}` |",
        f"| `exact` matches | {_fmt_mean_conf(ho_t['match_type_stats']['exact'])} | {_fmt_mean_conf(ho_f['match_type_stats']['exact'])} |",
        f"| `alias` schema matches (`exact_alias` + `fuzzy_derived`) | {_fmt_mean_conf(ho_t['match_type_stats']['alias'])} | {_fmt_mean_conf(ho_f['match_type_stats']['alias'])} |",
        f"| — `exact_alias` (internal) | `{ho_t['internal_alias_breakdown']['exact_alias']}` | `{ho_f['internal_alias_breakdown']['exact_alias']}` |",
        f"| — `fuzzy_derived` (internal) | `{ho_t['internal_alias_breakdown']['fuzzy_derived']}` | `{ho_f['internal_alias_breakdown']['fuzzy_derived']}` |",
        f"| `semantic` matches | {_fmt_mean_conf(ho_t['match_type_stats']['semantic'])} | {_fmt_mean_conf(ho_f['match_type_stats']['semantic'])} |",
        "",
        f"## 3. Dev Split Side-by-Side Summary (`dev`, n={dv_t['total_records']})",
        "",
        "| Metric | `allow_semantic=True` | `allow_semantic=False` |",
        "| --- | --- | --- |",
        f"| Coverage (`>= 1` extracted skill) | `{dv_t['coverage_count']} / {dv_t['total_records']}` (`{dv_t['coverage_pct']}%`) | `{dv_f['coverage_count']} / {dv_f['total_records']}` (`{dv_f['coverage_pct']}%`) |",
        f"| Mean per-record Jaccard agreement (all) | `{dv_t['mean_jaccard_all']}` | `{dv_f['mean_jaccard_all']}` |",
        f"| Skill instances **only in `nlp_engine`** | `{dv_t['only_nlp_engine_instances']}` | `{dv_f['only_nlp_engine_instances']}` |",
        f"| `exact` / `alias` / `semantic` counts | `{dv_t['match_type_stats']['exact']['count']}` / `{dv_t['match_type_stats']['alias']['count']}` / `{dv_t['match_type_stats']['semantic']['count']}` | `{dv_f['match_type_stats']['exact']['count']}` / `{dv_f['match_type_stats']['alias']['count']}` / `{dv_f['match_type_stats']['semantic']['count']}` |",
        "",
        "## 4. Top 30 Most Frequent `unmapped_terms` (`held_out`, `allow_semantic=True`)",
        "",
        "| Rank | Example Surface Term | Normalized Term | Document Count | Share (%) | Discovery Source |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for rank, item in enumerate(ho_t["top_30_unmapped"], start=1):
        lines.append(
            f"| {rank} | `{item['term']}` | `{item['normalized']}` | `{item['doc_count']}` | `{item['doc_share_pct']}%` | `{item['discovery_source']}` |"
        )

    lines.extend(
        [
            "",
            f"## 5. Held-Out Random Sample of {len(ho_t['manual_review_sample'])} Records (`allow_semantic=True`, seed={summary['seed']})",
            "",
        ]
    )
    for idx, rec in enumerate(ho_t["manual_review_sample"], start=1):
        ds_skills = ", ".join(f"`{s}`" for s in rec["dataset_required_skills"]) or "_none_"
        ext_ids = ", ".join(f"`{e['skill_id']}`" for e in rec["extracted_skills"]) or "_none_"
        unmapped_str = ", ".join(f"`{u}`" for u in rec["unmapped_terms"][:15]) or "_none_"
        lines.extend(
            [
                f"### {idx}. `{rec['job_id']}` — {_truncate(rec['title'], 100)}",
                f"- **Category:** `{rec['career_category_id']}` | **Location:** `{rec['location']}` | **Jaccard agreement:** `{round(rec['jaccard'], 4)}`",
                f"- **Dataset `required_skills` (weak labels):** {ds_skills}",
                f"- **`nlp_engine` extracted skills:** {ext_ids}",
                f"- **Sample `unmapped_terms` (first 15):** {unmapped_str}",
            ]
        )
        if rec["extracted_skills"]:
            lines.append("- **Evidence snippets:**")
            for item in rec["extracted_skills"]:
                ev = _truncate(item["evidence"], 140).replace("`", "'")
                lines.append(
                    f"  - `{item['skill_id']}` (`{item['match_type']}`, conf `{item['confidence']}`, matched `{item['matched_text']}`): \"{ev}\""
                )
        lines.append("")

    return "\n".join(lines).rstrip() + "\n"


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        description="Evaluate CareerAI NLP skill extraction on dev/held-out splits of jobs_clean.jsonl."
    )
    parser.add_argument(
        "dataset_path",
        type=Path,
        help="Path to jobs_clean.jsonl (read-only external input).",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=42,
        help="Fixed random seed for manual review sample (default: 42).",
    )
    parser.add_argument(
        "--sample-size",
        type=int,
        default=10,
        help="Number of random held-out records to include in report (default: 10).",
    )
    parser.add_argument(
        "--output-report",
        type=Path,
        default=DEFAULT_REPORT_PATH,
        help=f"Output markdown report path (default: {DEFAULT_REPORT_PATH}).",
    )
    parser.add_argument(
        "--output-semantic-csv",
        type=Path,
        default=DEFAULT_SEMANTIC_CSV_PATH,
        help=f"Output semantic review CSV path (default: {DEFAULT_SEMANTIC_CSV_PATH}).",
    )
    args = parser.parse_args(argv)

    summary = evaluate_dataset(
        args.dataset_path,
        seed=args.seed,
        sample_size=args.sample_size,
        report_path=args.output_report,
        semantic_csv_path=args.output_semantic_csv,
    )

    ho_t = summary["held_out"]["allow_semantic_true"]
    ho_f = summary["held_out"]["allow_semantic_false"]
    print(f"Environment        : {summary['environment']['os']} | Python {summary['environment']['python']}")
    print(f"Embedding backend  : {summary['environment']['embedding_backend']}")
    print(f"Tokenizer backend  : {summary['environment']['tokenizer_backend']}")
    print(f"Split counts       : dev={summary['dev_records']}, held_out={summary['held_out_records']} (total={summary['total_records']}, {summary['elapsed_seconds']} s)")
    print(
        f"Held-out sem=True  : cov={ho_t['coverage_count']}/{ho_t['total_records']} ({ho_t['coverage_pct']}%), "
        f"jaccard={ho_t['mean_jaccard_all']}, only_nlp={ho_t['only_nlp_engine_instances']}, "
        f"counts={{exact:{ho_t['match_type_stats']['exact']['count']}, alias:{ho_t['match_type_stats']['alias']['count']} "
        f"(fuzzy:{ho_t['internal_alias_breakdown']['fuzzy_derived']}), semantic:{ho_t['match_type_stats']['semantic']['count']}}}"
    )
    print(
        f"Held-out sem=False : cov={ho_f['coverage_count']}/{ho_f['total_records']} ({ho_f['coverage_pct']}%), "
        f"jaccard={ho_f['mean_jaccard_all']}, only_nlp={ho_f['only_nlp_engine_instances']}, "
        f"counts={{exact:{ho_f['match_type_stats']['exact']['count']}, alias:{ho_f['match_type_stats']['alias']['count']} "
        f"(fuzzy:{ho_f['internal_alias_breakdown']['fuzzy_derived']}), semantic:{ho_f['match_type_stats']['semantic']['count']}}}"
    )
    print(f"Semantic CSV       : {args.output_semantic_csv} ({summary['semantic_review_row_count']} rows)")
    print(f"Report written to  : {args.output_report}")


if __name__ == "__main__":
    main()

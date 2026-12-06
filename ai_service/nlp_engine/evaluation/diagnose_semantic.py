"""Diagnostic script to inspect semantic and low-confidence (< 0.8) skill matches.

Runs ``extract_job_skills`` over a JSONL job dataset (provided via CLI argument,
without copying or modifying it) and prints grouped ``(skill_id, matched_text)``
records ONLY where ``match_type == "semantic"`` or ``confidence < 0.8``.
"""

from __future__ import annotations

import argparse
import json
import platform
import statistics
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

_REPO_ROOT = Path(__file__).resolve().parents[3]
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from ai_service.nlp_engine import extract_job_skills
from ai_service.nlp_engine.extractor.embeddings import get_active_embedding_backend
from ai_service.nlp_engine.extractor.spacy_pipeline import get_active_spacy_model_name


def _truncate_snippet(text: str, max_len: int = 180) -> str:
    clean = " ".join(text.split())
    if len(clean) <= max_len:
        return clean
    return clean[: max_len - 3].rstrip() + "..."


def diagnose_dataset(
    jsonl_path: Path,
    *,
    confidence_threshold: float = 0.8,
    top_n: int = 40,
) -> list[dict[str, Any]]:
    """Run extraction on ``jsonl_path`` and return top grouped semantic/low-conf matches."""
    if not jsonl_path.exists():
        raise FileNotFoundError(f"Dataset file not found: {jsonl_path}")

    groups: dict[tuple[str, str], dict[str, Any]] = defaultdict(
        lambda: {"count": 0, "confidences": [], "match_types": set(), "evidence": ""}
    )
    total_records = 0

    with jsonl_path.open("r", encoding="utf-8") as fh:
        for line_no, raw_line in enumerate(fh, start=1):
            stripped = raw_line.strip()
            if not stripped:
                continue
            try:
                rec = json.loads(stripped)
            except json.JSONDecodeError as exc:
                raise ValueError(f"Invalid JSON on line {line_no} of {jsonl_path}: {exc}") from exc

            total_records += 1
            job_id = str(rec.get("job_id", "")) or f"line_{line_no}"
            title = str(rec.get("title", "")).strip()
            description = str(rec.get("description", "")).strip()
            language = str(rec.get("language") or "en").strip() or "en"
            combined = f"{title}. {description}" if title else description

            out = extract_job_skills(combined, document_id=job_id, language=language)
            for item in out["extracted_skills"]:
                conf = float(item["confidence"])
                mtype = str(item["match_type"])
                if mtype == "semantic" or conf < confidence_threshold:
                    key = (str(item["skill_id"]), str(item["matched_text"]))
                    entry = groups[key]
                    entry["count"] += 1
                    entry["confidences"].append(conf)
                    entry["match_types"].add(mtype)
                    if not entry["evidence"]:
                        entry["evidence"] = _truncate_snippet(str(item["evidence"]), 180)

    ranked: list[dict[str, Any]] = []
    for (skill_id, matched_text), data in groups.items():
        confs = data["confidences"]
        ranked.append(
            {
                "skill_id": skill_id,
                "matched_text": matched_text,
                "match_types": sorted(data["match_types"]),
                "count": data["count"],
                "mean_confidence": round(statistics.mean(confs), 4),
                "min_confidence": round(min(confs), 4),
                "max_confidence": round(max(confs), 4),
                "evidence": data["evidence"],
            }
        )

    ranked.sort(key=lambda r: (-r["count"], r["skill_id"], r["matched_text"]))

    print(f"Environment        : {platform.system()} {platform.release()} | Python {platform.python_version()}")
    print(f"Embedding backend  : {get_active_embedding_backend()}")
    print(f"Tokenizer backend  : {get_active_spacy_model_name()}")
    print(f"Records evaluated  : {total_records}")
    print(f"Matching groups    : {len(ranked)} (showing top {min(top_n, len(ranked))})")
    print("-" * 80)

    if not ranked:
        print(f"0 matches with match_type == 'semantic' or confidence < {confidence_threshold}.")
        return []

    for idx, row in enumerate(ranked[:top_n], start=1):
        mtypes_str = ",".join(row["match_types"])
        print(
            f"{idx:2d}. ({row['skill_id']}, {row['matched_text']!r}) | "
            f"count={row['count']} | match_type={mtypes_str} | "
            f"conf={row['mean_confidence']} (range {row['min_confidence']}..{row['max_confidence']})\n"
            f"    evidence: {row['evidence']}"
        )

    return ranked[:top_n]


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        description="Inspect semantic and low-confidence (< 0.8) skill matches on jobs_clean.jsonl."
    )
    parser.add_argument(
        "dataset_path",
        type=Path,
        help="Path to jobs_clean.jsonl (read-only external input).",
    )
    parser.add_argument(
        "--confidence-threshold",
        type=float,
        default=0.8,
        help="Confidence threshold below which matches are printed (default: 0.8).",
    )
    parser.add_argument(
        "--top-n",
        type=int,
        default=40,
        help="Maximum number of (skill_id, matched_text) groups to print (default: 40).",
    )
    args = parser.parse_args(argv)
    diagnose_dataset(
        args.dataset_path,
        confidence_threshold=args.confidence_threshold,
        top_n=args.top_n,
    )


if __name__ == "__main__":
    main()

"""Score human-labelled semantic matches from evaluation/semantic_review.csv."""

from __future__ import annotations

import argparse
import csv
from collections import Counter
from pathlib import Path

DEFAULT_CSV_PATH = Path(__file__).resolve().parent / "semantic_review.csv"


def score_review_csv(csv_path: Path) -> dict[str, object]:
    """Compute precision over rows labelled 'correct' or 'incorrect'."""
    if not csv_path.exists():
        raise FileNotFoundError(f"Review CSV not found: {csv_path}")

    total_rows = 0
    correct = 0
    incorrect = 0
    unlabelled = 0
    invalid_labels: list[str] = []
    per_skill: dict[str, Counter[str]] = {}

    with csv_path.open("r", encoding="utf-8", newline="") as fh:
        reader = csv.DictReader(fh)
        required_cols = {
            "job_id",
            "skill_id",
            "matched_text",
            "confidence",
            "evidence",
            "reviewer_label",
            "reviewer_note",
        }
        if reader.fieldnames is None or not required_cols.issubset(set(reader.fieldnames)):
            raise ValueError(
                f"CSV missing required columns {sorted(required_cols)}; found {reader.fieldnames}"
            )

        for row in reader:
            total_rows += 1
            sid = str(row["skill_id"]).strip()
            label = str(row["reviewer_label"]).strip().lower()
            counts = per_skill.setdefault(sid, Counter())

            if label == "":
                unlabelled += 1
                counts["unlabelled"] += 1
            elif label == "correct":
                correct += 1
                counts["correct"] += 1
            elif label == "incorrect":
                incorrect += 1
                counts["incorrect"] += 1
            else:
                invalid_labels.append(label)

    if invalid_labels:
        raise ValueError(
            f"Invalid reviewer_label values found (expected 'correct', 'incorrect', or empty): "
            f"{sorted(set(invalid_labels))}"
        )

    reviewed = correct + incorrect
    precision = round((correct / reviewed) * 100.0, 2) if reviewed > 0 else None

    print(f"Review CSV   : {csv_path}")
    print(f"Total rows   : {total_rows}")
    print(f"Reviewed     : {reviewed} (correct={correct}, incorrect={incorrect})")
    print(f"Unlabelled   : {unlabelled}")
    if precision is None:
        print("Precision    : N/A (0 rows labelled yet)")
    else:
        print(f"Precision    : {precision}% ({correct}/{reviewed})")
        print("Per skill_id :")
        for sid in sorted(per_skill):
            c = per_skill[sid]
            s_rev = c["correct"] + c["incorrect"]
            if s_rev > 0:
                s_prec = round((c["correct"] / s_rev) * 100.0, 2)
                print(f"  - {sid}: {s_prec}% ({c['correct']}/{s_rev}, unlabelled={c['unlabelled']})")

    return {
        "total_rows": total_rows,
        "reviewed": reviewed,
        "correct": correct,
        "incorrect": incorrect,
        "unlabelled": unlabelled,
        "precision_pct": precision,
    }


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        description="Compute semantic-match precision from human-labelled semantic_review.csv."
    )
    parser.add_argument(
        "csv_path",
        nargs="?",
        type=Path,
        default=DEFAULT_CSV_PATH,
        help=f"Path to semantic_review.csv (default: {DEFAULT_CSV_PATH}).",
    )
    args = parser.parse_args(argv)
    score_review_csv(args.csv_path)


if __name__ == "__main__":
    main()

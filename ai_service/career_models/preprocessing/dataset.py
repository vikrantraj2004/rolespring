import json
from collections import Counter
from pathlib import Path
from typing import Iterable

from jsonschema import ValidationError, validate
import pandas as pd
from sklearn.model_selection import train_test_split

from ..config import CATEGORY_IDS, RANDOM_SEED, TEST_SIZE
from ..contracts import load_schema


def load_jsonl(path: str | Path) -> list[dict]:
    """Load JSONL records and validate required job-record fields."""
    path = Path(path)
    if not path.is_file():
        raise FileNotFoundError(f"Dataset not found: {path}")

    schema = load_schema("job_record.schema.json")

    records = []
    with path.open("r", encoding="utf-8") as handle:
        for line_number, line in enumerate(handle, start=1):
            if not line.strip():
                continue
            record = json.loads(line)
            try:
                validate(instance=record, schema=schema)
            except ValidationError as exc:
                raise ValueError(
                    f"Invalid job record at {path}:{line_number}: {exc.message}"
                ) from exc
            records.append(record)

    if not records:
        raise ValueError(f"No records found in {path}")
    return records


def records_to_dataframe(records: Iterable[dict]) -> pd.DataFrame:
    """Convert valid records to title-and-description training text."""
    frame = pd.DataFrame(records)
    frame["text"] = (
        frame["title"].fillna("").astype(str).str.strip()
        + " "
        + frame["description"].fillna("").astype(str).str.strip()
    ).str.strip()
    return frame


def inspect_class_counts(labels: Iterable[str]) -> dict[str, int]:
    counts = Counter(labels)
    return {category: counts.get(category, 0) for category in CATEGORY_IDS}


def active_categories(labels: Iterable[str]) -> tuple[str, ...]:
    """Return canonical categories present in the given labels."""
    counts = Counter(labels)
    return tuple(category for category in CATEGORY_IDS if counts.get(category, 0) > 0)


def stratified_split(
    frame: pd.DataFrame,
    test_size: float = TEST_SIZE,
    random_seed: int = RANDOM_SEED,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Create a reproducible stratified split across active categories."""
    counts = Counter(frame["career_category_id"])
    if len(counts) < 2 or any(count < 2 for count in counts.values()):
        raise ValueError(
            f"Cannot perform stratified splitting; active class counts are {dict(counts)}"
        )

    class_count = len(counts)
    test_rows = max(class_count, int(round(len(frame) * test_size)))
    if test_rows >= len(frame):
        raise ValueError("Dataset is too small for a train/test split")

    train, test = train_test_split(
        frame,
        test_size=test_size,
        random_state=random_seed,
        stratify=frame["career_category_id"],
    )
    return train.reset_index(drop=True), test.reset_index(drop=True)


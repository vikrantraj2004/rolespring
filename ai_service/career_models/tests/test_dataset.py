import unittest

from ..config import BASE_DIR, CANONICAL_DATASET_PATH
from ..preprocessing.dataset import (
    active_categories,
    inspect_class_counts,
    load_jsonl,
    records_to_dataframe,
    stratified_split,
)
from ..preprocessing.text import clean_text


class DatasetTests(unittest.TestCase):
    def test_synthetic_fixture_loads_and_has_all_categories(self):
        path = BASE_DIR / "data" / "synthetic_jobs.jsonl"
        records = load_jsonl(path)
        frame = records_to_dataframe(records)
        counts = inspect_class_counts(frame["career_category_id"])

        self.assertEqual(len(records), 35)
        self.assertTrue(all(count == 5 for count in counts.values()))
        self.assertIn("ai_ml_engineer", counts)

    def test_pipeline_dataset_loads_and_splits_active_categories(self):
        path = (
            CANONICAL_DATASET_PATH
            if CANONICAL_DATASET_PATH.is_file()
            else BASE_DIR / "data_pipeline" / "outputs" / "jobs_clean.jsonl"
        )
        records = load_jsonl(path)
        frame = records_to_dataframe(records)
        counts = inspect_class_counts(frame["career_category_id"])
        present = active_categories(frame["career_category_id"])

        self.assertEqual(len(records), 906)
        self.assertEqual(counts["ux_ui_designer"], 0)
        self.assertEqual(len(present), 6)

        train_frame, test_frame = stratified_split(frame)
        self.assertEqual(len(train_frame) + len(test_frame), len(frame))
        self.assertEqual(set(test_frame["career_category_id"]), set(present))

    def test_text_cleaning_is_deterministic_and_preserves_tech_tokens(self):
        self.assertEqual(
            clean_text("  Build   PYTHON / ML systems!! "),
            "build python ml systems",
        )
        self.assertEqual(
            clean_text("Build Node.js, C++, and C# pipelines."),
            "build node.js c++ and c# pipelines",
        )


if __name__ == "__main__":
    unittest.main()

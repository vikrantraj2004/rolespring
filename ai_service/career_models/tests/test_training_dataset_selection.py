import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from ..training.train_models import _default_dataset_path


class TrainingDatasetSelectionTests(unittest.TestCase):
    def test_default_dataset_path_returns_canonical_file(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            canonical = Path(temp_dir) / "jobs_clean.jsonl"
            canonical.write_text('{"id":"example"}\n', encoding="utf-8")
            with patch(
                "ai_service.career_models.training.train_models.CANONICAL_DATASET_PATH",
                canonical,
            ):
                self.assertEqual(_default_dataset_path(), canonical)

    def test_missing_canonical_dataset_fails_instead_of_falling_back(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            missing = Path(temp_dir) / "missing" / "jobs_clean.jsonl"
            with patch(
                "ai_service.career_models.training.train_models.CANONICAL_DATASET_PATH",
                missing,
            ):
                with self.assertRaisesRegex(FileNotFoundError, "Canonical RoleSpring dataset"):
                    _default_dataset_path()


if __name__ == "__main__":
    unittest.main()

import json
import unittest
import warnings

import sklearn
from jsonschema import ValidationError, validate
from sklearn.exceptions import InconsistentVersionWarning

from ..config import BASE_DIR
from ..contracts import load_schema
from ..evaluation.evaluate import evaluate_predictions
from ..inference.predict import CareerPredictor, SUPPORTED_MODEL_TYPES, predict


class ContractAndPredictionTests(unittest.TestCase):
    def test_invalid_prediction_input_is_rejected(self):
        with self.assertRaises(ValidationError):
            predict({"text": ""}, model_type="traditional")

    def test_top_k_is_limited_by_schema(self):
        with self.assertRaises(ValidationError):
            predict({"text": "Software engineer", "top_k": 8}, model_type="traditional")

    def test_unknown_model_type_is_rejected(self):
        with self.assertRaises(ValueError):
            predict({"text": "Software engineer"}, model_type="unknown")

    def test_sample_input_and_output_conform_to_schemas(self):
        sample_in = json.loads(
            (BASE_DIR / "sample_input.json").read_text(encoding="utf-8")
        )
        sample_out = json.loads(
            (BASE_DIR / "sample_output.json").read_text(encoding="utf-8")
        )
        validate(instance=sample_in, schema=load_schema("prediction_input.schema.json"))
        validate(instance=sample_out, schema=load_schema("prediction_output.schema.json"))

    def test_all_packaged_models_predict_valid_contract_without_version_warning(self):
        predictor = CareerPredictor()
        payload = {
            "text": "Develop Python machine learning pipelines, SQL analytics, and REST APIs.",
            "language": "en",
            "top_k": 3,
        }
        output_schema = load_schema("prediction_output.schema.json")
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always", InconsistentVersionWarning)
            for model_type in SUPPORTED_MODEL_TYPES:
                result = predictor.predict(payload, model_type=model_type)
                validate(instance=result, schema=output_schema)
                self.assertEqual(result["score_type"], "normalized_score")
                self.assertEqual(len(result["predictions"]), 3)
                self.assertGreaterEqual(
                    result["predictions"][0]["score"],
                    result["predictions"][-1]["score"],
                )
        inconsistent = [
            w for w in caught if issubclass(w.category, InconsistentVersionWarning)
        ]
        self.assertEqual(inconsistent, [])

    def test_packaged_metadata_records_training_environment(self):
        for filename in (
            "traditional_metadata.json",
            "naive_bayes_metadata.json",
            "svm_metadata.json",
            "bilstm_config.json",
        ):
            meta = json.loads(
                (BASE_DIR / "artifacts" / filename).read_text(encoding="utf-8")
            )
            self.assertIn("training_environment", meta)
            self.assertEqual(
                meta["training_environment"]["scikit-learn"],
                sklearn.__version__,
            )

    def test_evaluation_outputs_all_required_metrics(self):
        metrics = evaluate_predictions(
            ["software_engineer", "ai_ml_engineer"],
            ["software_engineer", "ai_ml_engineer"],
            labels=["software_engineer", "ai_ml_engineer"],
        )
        self.assertEqual(metrics["accuracy"], 1.0)
        self.assertEqual(metrics["macro_precision"], 1.0)
        self.assertEqual(metrics["macro_recall"], 1.0)
        self.assertEqual(metrics["macro_f1"], 1.0)
        self.assertEqual(metrics["confusion_matrix"], [[1, 0], [0, 1]])


if __name__ == "__main__":
    unittest.main()

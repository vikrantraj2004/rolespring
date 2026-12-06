import unittest

from ..config import BASE_DIR
from ..models.traditional import (
    experiment_traditional_models,
    predict_nb_or_svm,
    predict_traditional,
    train_naive_bayes,
    train_svm,
    train_traditional,
)
from ..preprocessing.dataset import load_jsonl, records_to_dataframe


class TraditionalTests(unittest.TestCase):
    def test_traditional_model_trains_and_orders_top_k(self):
        frame = records_to_dataframe(
            load_jsonl(BASE_DIR / "data" / "synthetic_jobs.jsonl")
        )
        model = train_traditional(frame)
        predictions = predict_traditional(
            model,
            ["Python machine learning engineer"],
            top_k=3,
        )[0]

        self.assertEqual(len(predictions), 3)
        self.assertGreaterEqual(predictions[0]["score"], predictions[-1]["score"])

    def test_naive_bayes_and_svm_train_and_predict(self):
        frame = records_to_dataframe(
            load_jsonl(BASE_DIR / "data" / "synthetic_jobs.jsonl")
        )

        for model in (
            train_naive_bayes(frame),
            train_svm(frame),
        ):
            predictions = predict_nb_or_svm(
                model,
                ["Build Python machine learning models"],
                top_k=3,
            )[0]
            self.assertEqual(len(predictions), 3)
            self.assertGreaterEqual(predictions[0]["score"], predictions[-1]["score"])

    def test_experiment_runner_returns_all_three_models(self):
        frame = records_to_dataframe(
            load_jsonl(BASE_DIR / "data" / "synthetic_jobs.jsonl")
        )
        results = experiment_traditional_models(frame)
        self.assertEqual(set(results.keys()), {"traditional", "naive_bayes", "svm"})
        for entry in results.values():
            self.assertIn("best_params", entry)
            self.assertGreaterEqual(entry["best_cv_macro_f1"], 0.0)


if __name__ == "__main__":
    unittest.main()

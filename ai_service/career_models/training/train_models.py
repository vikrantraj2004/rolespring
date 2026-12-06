import argparse
import json
from pathlib import Path

from sklearn.model_selection import train_test_split

from ..config import (
    BASE_DIR,
    CANONICAL_DATASET_PATH,
    CATEGORY_IDS,
    RANDOM_SEED,
    get_training_environment,
)
from ..evaluation.evaluate import save_comparison_chart, save_evaluation
from ..models.bilstm import predict_bilstm, save_bilstm, train_bilstm
from ..models.traditional import (
    experiment_traditional_models,
    predict_nb_or_svm,
    predict_traditional,
    save_naive_bayes,
    save_svm,
    save_traditional,
)
from ..preprocessing.dataset import (
    active_categories,
    inspect_class_counts,
    load_jsonl,
    records_to_dataframe,
    stratified_split,
)


def _default_dataset_path() -> Path:
    """Return the canonical RoleSpring dataset or fail clearly.

    Synthetic fixtures and bundled copies are never selected implicitly.
    """
    if not CANONICAL_DATASET_PATH.is_file():
        raise FileNotFoundError(
            "Canonical RoleSpring dataset was not found at "
            f"'{CANONICAL_DATASET_PATH}'. Place jobs_clean.jsonl at the "
            "canonical data_pipeline output path, pass --dataset <path>, "
            "or explicitly select the development fixture with --use-synthetic."
        )
    return CANONICAL_DATASET_PATH


def train_all(dataset_path: str | Path) -> dict:
    records = load_jsonl(dataset_path)
    frame = records_to_dataframe(records)
    counts = inspect_class_counts(frame["career_category_id"])
    present = active_categories(frame["career_category_id"])
    missing = [category for category in CATEGORY_IDS if category not in present]
    if len(present) < 2:
        raise ValueError(f"Dataset must contain at least two active categories: {counts}")

    train_frame, test_frame = stratified_split(frame)
    test_texts = test_frame["text"].tolist()
    test_labels = test_frame["career_category_id"].tolist()

    experiments = experiment_traditional_models(train_frame, random_seed=RANDOM_SEED)

    traditional = experiments["traditional"]["model"]
    traditional_metadata = save_traditional(
        traditional,
        hyperparameters=experiments["traditional"]["best_params"],
    )
    traditional_predictions = [
        prediction[0]["career_category_id"]
        for prediction in predict_traditional(traditional, test_texts, top_k=1)
    ]
    traditional_metrics = save_evaluation(
        test_labels,
        traditional_predictions,
        traditional_metadata["model_name"],
        labels=present,
    )

    naive_bayes = experiments["naive_bayes"]["model"]
    naive_bayes_metadata = save_naive_bayes(
        naive_bayes,
        hyperparameters=experiments["naive_bayes"]["best_params"],
    )
    naive_bayes_predictions = [
        prediction[0]["career_category_id"]
        for prediction in predict_nb_or_svm(naive_bayes, test_texts, top_k=1)
    ]
    naive_bayes_metrics = save_evaluation(
        test_labels,
        naive_bayes_predictions,
        naive_bayes_metadata["model_name"],
        labels=present,
    )

    svm = experiments["svm"]["model"]
    svm_metadata = save_svm(
        svm,
        hyperparameters=experiments["svm"]["best_params"],
    )
    svm_predictions = [
        prediction[0]["career_category_id"]
        for prediction in predict_nb_or_svm(svm, test_texts, top_k=1)
    ]
    svm_metrics = save_evaluation(
        test_labels,
        svm_predictions,
        svm_metadata["model_name"],
        labels=present,
    )

    train_texts = train_frame["text"].tolist()
    train_labels = train_frame["career_category_id"].tolist()
    bi_train_texts, valid_texts, bi_train_labels, valid_labels = train_test_split(
        train_texts,
        train_labels,
        test_size=0.25,
        random_state=RANDOM_SEED,
        stratify=train_labels,
    )

    bilstm, bilstm_artifact = train_bilstm(
        bi_train_texts,
        bi_train_labels,
        valid_texts,
        valid_labels,
    )
    bilstm_metadata = save_bilstm(bilstm, bilstm_artifact)
    bilstm_predictions = [
        prediction[0]["career_category_id"]
        for prediction in predict_bilstm(bilstm, bilstm_metadata, test_texts, top_k=1)
    ]
    bilstm_metrics = save_evaluation(
        test_labels,
        bilstm_predictions,
        bilstm_metadata["model_name"],
        labels=present,
    )

    comparison_rows = [
        {
            "model_key": key,
            "model": metrics["model_name"],
            "accuracy": metrics["accuracy"],
            "macro_precision": metrics["macro_precision"],
            "macro_recall": metrics["macro_recall"],
            "macro_f1": metrics["macro_f1"],
            "weighted_f1": metrics["weighted_f1"],
        }
        for key, metrics in (
            ("traditional", traditional_metrics),
            ("naive_bayes", naive_bayes_metrics),
            ("svm", svm_metrics),
            ("bilstm", bilstm_metrics),
        )
    ]
    save_comparison_chart(comparison_rows)

    best_by_macro_f1 = max(comparison_rows, key=lambda row: (row["macro_f1"], row["accuracy"]))
    best_by_accuracy = max(comparison_rows, key=lambda row: (row["accuracy"], row["macro_f1"]))

    dataset_is_synthetic = (
        "synthetic_fixture" in set(frame.get("source", []).tolist())
        or "synthetic" in str(dataset_path).lower()
    )
    cv_summary = {
        key: {
            "best_params": details["best_params"],
            "best_cv_macro_f1": details["best_cv_macro_f1"],
            "best_cv_accuracy": details["best_cv_accuracy"],
            "cv_folds": details["cv_folds"],
            "trials": details["trials"],
        }
        for key, details in experiments.items()
    }

    report = {
        "dataset": str(dataset_path),
        "dataset_is_synthetic": dataset_is_synthetic,
        "total_records": len(frame),
        "class_counts": counts,
        "active_categories": list(present),
        "missing_categories": missing,
        "train_records": len(train_frame),
        "test_records": len(test_frame),
        "bilstm_train_records": len(bi_train_texts),
        "bilstm_valid_records": len(valid_texts),
        "random_seed": RANDOM_SEED,
        "training_environment": get_training_environment(),
        "selection_methodology": {
            "intra_family_tuning": (
                "Hyperparameters within each traditional ML family (Logistic Regression, "
                "Multinomial Naive Bayes, Linear SVM) were selected via 3-fold StratifiedKFold "
                "cross-validation on the training split only. BiLSTM checkpoint selection used "
                "an internal 75/25 stratified validation split inside the training split."
            ),
            "cross_family_comparison": (
                "All four candidate models were evaluated on the identical 25% held-out test "
                "split to identify the strongest model family (tfidf_linear_svm). Because this "
                "same test split was used to compare and select the winning model across "
                "families, its scores should be treated as comparative benchmark metrics rather "
                "than an independent post-selection generalization estimate."
            ),
        },
        "cv_experiments": cv_summary,
        "summary": comparison_rows,
        "best_by_macro_f1": best_by_macro_f1["model"],
        "best_by_accuracy": best_by_accuracy["model"],
        "traditional": traditional_metrics,
        "naive_bayes": naive_bayes_metrics,
        "svm": svm_metrics,
        "bilstm": bilstm_metrics,
        "note": (
            "Synthetic fixtures must not be reported as genuine model performance."
            if dataset_is_synthetic
            else (
                "Genuine dataset evaluation over active categories present in the dataset. "
                f"Categories with 0 records excluded from active label metrics: {missing}."
                if missing
                else "Genuine dataset evaluation across all seven shared categories."
            )
        ),
    }
    report_path = BASE_DIR / "evaluation" / "comparison.json"
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description="Train and compare RoleSpring career classifiers")
    dataset_group = parser.add_mutually_exclusive_group()
    dataset_group.add_argument(
        "--dataset",
        type=Path,
        help="Explicit JSONL dataset path. Defaults to the canonical RoleSpring dataset.",
    )
    dataset_group.add_argument(
        "--use-synthetic",
        action="store_true",
        help="Explicitly use the small synthetic development fixture (not for performance claims).",
    )
    args = parser.parse_args()

    if args.use_synthetic:
        dataset_path = BASE_DIR / "data" / "synthetic_jobs.jsonl"
    elif args.dataset is not None:
        dataset_path = args.dataset
    else:
        try:
            dataset_path = _default_dataset_path()
        except FileNotFoundError as exc:
            parser.error(str(exc))

    if not dataset_path.is_file():
        parser.error(f"Dataset file does not exist: '{dataset_path}'")

    report = train_all(dataset_path)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()

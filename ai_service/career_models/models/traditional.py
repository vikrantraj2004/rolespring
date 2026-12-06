import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, f1_score
from sklearn.model_selection import StratifiedKFold
from sklearn.naive_bayes import MultinomialNB
from sklearn.pipeline import Pipeline
from sklearn.svm import LinearSVC

from ..config import (
    ARTIFACTS_DIR,
    CATEGORY_IDS,
    MODEL_NAMES,
    MODEL_VERSIONS,
    RANDOM_SEED,
    get_training_environment,
)
from ..preprocessing.text import clean_text


def _build_tfidf_vectorizer() -> TfidfVectorizer:
    return TfidfVectorizer(
        preprocessor=clean_text,
        lowercase=False,
        ngram_range=(1, 2),
        min_df=1,
        sublinear_tf=True,
        max_features=20000,
    )


def _format_top_k(classes: np.ndarray, scores: np.ndarray, top_k: int) -> list[list[dict]]:
    if not 1 <= top_k <= len(CATEGORY_IDS):
        raise ValueError(f"top_k must be between 1 and {len(CATEGORY_IDS)}")

    limit = min(top_k, len(classes))
    results = []
    for row in scores:
        indices = np.argsort(row)[::-1][:limit]
        results.append(
            [
                {"career_category_id": str(classes[int(i)]), "score": float(row[i])}
                for i in indices
            ]
        )
    return results


def _save_sklearn_artifact(
    model: Pipeline,
    artifacts_dir: str | Path,
    model_filename: str,
    metadata_filename: str,
    model_key: str,
    hyperparameters: dict | None = None,
) -> dict:
    artifacts_dir = Path(artifacts_dir)
    artifacts_dir.mkdir(parents=True, exist_ok=True)
    model_path = artifacts_dir / model_filename
    metadata_path = artifacts_dir / metadata_filename

    joblib.dump(model, model_path)
    classes = [str(c) for c in getattr(model, "classes_", ())]
    metadata = {
        "model_name": MODEL_NAMES[model_key],
        "model_version": MODEL_VERSIONS[model_key],
        "preprocessing": {
            "text_cleaner": "preprocessing/text.py:clean_text",
            "tfidf": {
                "ngram_range": [1, 2],
                "sublinear_tf": True,
                "max_features": 20000,
            },
        },
        "hyperparameters": hyperparameters or {},
        "trained_categories": classes,
        "missing_categories": [c for c in CATEGORY_IDS if c not in classes],
        "score_type": "normalized_score",
        "artifact_file": model_path.name,
        "training_environment": get_training_environment(),
    }
    metadata_path.write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    return metadata


def _load_sklearn_artifact(
    artifacts_dir: str | Path,
    model_filename: str,
    metadata_filename: str,
    missing_message: str,
) -> tuple[Pipeline, dict]:
    artifacts_dir = Path(artifacts_dir)
    model_path = artifacts_dir / model_filename
    metadata_path = artifacts_dir / metadata_filename
    if not model_path.is_file() or not metadata_path.is_file():
        raise FileNotFoundError(missing_message)
    model = joblib.load(model_path)
    metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    return model, metadata


def build_pipeline(C: float = 1.0) -> Pipeline:
    return Pipeline(
        [
            ("tfidf", _build_tfidf_vectorizer()),
            (
                "classifier",
                LogisticRegression(
                    C=C,
                    class_weight="balanced",
                    max_iter=1000,
                    random_state=RANDOM_SEED,
                ),
            ),
        ]
    )


def train_traditional(train_frame: pd.DataFrame, C: float = 1.0) -> Pipeline:
    model = build_pipeline(C=C)
    model.fit(train_frame["text"], train_frame["career_category_id"])
    return model


def save_traditional(
    model: Pipeline,
    artifacts_dir: str | Path = ARTIFACTS_DIR,
    hyperparameters: dict | None = None,
) -> dict:
    return _save_sklearn_artifact(
        model=model,
        artifacts_dir=artifacts_dir,
        model_filename="traditional_model.joblib",
        metadata_filename="traditional_metadata.json",
        model_key="traditional",
        hyperparameters=hyperparameters,
    )


def load_traditional(artifacts_dir: str | Path = ARTIFACTS_DIR) -> tuple[Pipeline, dict]:
    return _load_sklearn_artifact(
        artifacts_dir=artifacts_dir,
        model_filename="traditional_model.joblib",
        metadata_filename="traditional_metadata.json",
        missing_message="Traditional ML artifacts are missing. Train the model before inference.",
    )


def predict_traditional(model: Pipeline, texts: list[str], top_k: int = 3) -> list[list[dict]]:
    if not texts:
        raise ValueError("texts must contain at least one item")
    if not hasattr(model, "predict_proba") or not hasattr(model, "classes_"):
        raise TypeError("A fitted pipeline with probability output is required")

    probabilities = model.predict_proba(texts)
    return _format_top_k(model.classes_, probabilities, top_k)


def build_naive_bayes_pipeline(alpha: float = 0.5, fit_prior: bool = True) -> Pipeline:
    return Pipeline(
        [
            ("tfidf", _build_tfidf_vectorizer()),
            ("classifier", MultinomialNB(alpha=alpha, fit_prior=fit_prior)),
        ]
    )


def train_naive_bayes(
    train_frame: pd.DataFrame,
    alpha: float = 0.5,
    fit_prior: bool = True,
) -> Pipeline:
    model = build_naive_bayes_pipeline(alpha=alpha, fit_prior=fit_prior)
    model.fit(train_frame["text"], train_frame["career_category_id"])
    return model


def save_naive_bayes(
    model: Pipeline,
    artifacts_dir: str | Path = ARTIFACTS_DIR,
    hyperparameters: dict | None = None,
) -> dict:
    return _save_sklearn_artifact(
        model=model,
        artifacts_dir=artifacts_dir,
        model_filename="naive_bayes_model.joblib",
        metadata_filename="naive_bayes_metadata.json",
        model_key="naive_bayes",
        hyperparameters=hyperparameters,
    )


def load_naive_bayes(artifacts_dir: str | Path = ARTIFACTS_DIR) -> tuple[Pipeline, dict]:
    return _load_sklearn_artifact(
        artifacts_dir=artifacts_dir,
        model_filename="naive_bayes_model.joblib",
        metadata_filename="naive_bayes_metadata.json",
        missing_message="Naive Bayes artifacts are missing. Train the model before inference.",
    )


def build_svm_pipeline(C: float = 1.0) -> Pipeline:
    return Pipeline(
        [
            ("tfidf", _build_tfidf_vectorizer()),
            (
                "classifier",
                LinearSVC(
                    C=C,
                    class_weight="balanced",
                    random_state=RANDOM_SEED,
                ),
            ),
        ]
    )


def train_svm(train_frame: pd.DataFrame, C: float = 1.0) -> Pipeline:
    model = build_svm_pipeline(C=C)
    model.fit(train_frame["text"], train_frame["career_category_id"])
    return model


def save_svm(
    model: Pipeline,
    artifacts_dir: str | Path = ARTIFACTS_DIR,
    hyperparameters: dict | None = None,
) -> dict:
    return _save_sklearn_artifact(
        model=model,
        artifacts_dir=artifacts_dir,
        model_filename="svm_model.joblib",
        metadata_filename="svm_metadata.json",
        model_key="svm",
        hyperparameters=hyperparameters,
    )


def load_svm(artifacts_dir: str | Path = ARTIFACTS_DIR) -> tuple[Pipeline, dict]:
    return _load_sklearn_artifact(
        artifacts_dir=artifacts_dir,
        model_filename="svm_model.joblib",
        metadata_filename="svm_metadata.json",
        missing_message="SVM artifacts are missing. Train the model before inference.",
    )


def predict_nb_or_svm(model: Pipeline, texts: list[str], top_k: int = 3) -> list[list[dict]]:
    if not texts:
        raise ValueError("texts must contain at least one item")
    if not 1 <= top_k <= len(CATEGORY_IDS):
        raise ValueError(f"top_k must be between 1 and {len(CATEGORY_IDS)}")

    classes = model.classes_
    if hasattr(model, "predict_proba"):
        raw_scores = model.predict_proba(texts)
    else:
        raw_scores = model.decision_function(texts)
        if raw_scores.ndim == 1:
            raw_scores = np.column_stack((-raw_scores, raw_scores))

    normalized_rows = []
    for row in raw_scores:
        row_min = float(np.min(row))
        row_max = float(np.max(row))
        if row_max == row_min:
            normalized = np.ones_like(row, dtype=float) / len(row)
        else:
            shifted = row - row_min
            normalized = shifted / float(np.sum(shifted))
        normalized_rows.append(normalized)
    return _format_top_k(classes, np.asarray(normalized_rows), top_k)


def _cross_validate_candidate(
    builder,
    params: dict,
    texts: pd.Series,
    labels: pd.Series,
    splitter: StratifiedKFold,
) -> dict:
    fold_f1s = []
    fold_accs = []
    for train_idx, val_idx in splitter.split(texts, labels):
        estimator = builder(**params)
        estimator.fit(texts.iloc[train_idx], labels.iloc[train_idx])
        preds = estimator.predict(texts.iloc[val_idx])
        y_val = labels.iloc[val_idx]
        fold_f1s.append(float(f1_score(y_val, preds, average="macro", zero_division=0)))
        fold_accs.append(float(accuracy_score(y_val, preds)))

    return {
        "params": params,
        "cv_macro_f1": float(np.mean(fold_f1s)),
        "cv_accuracy": float(np.mean(fold_accs)),
    }


def experiment_traditional_models(
    train_frame: pd.DataFrame,
    random_seed: int = RANDOM_SEED,
) -> dict:
    """Run StratifiedKFold experiments on train_frame only and fit best pipelines."""
    texts = train_frame["text"].reset_index(drop=True)
    labels = train_frame["career_category_id"].reset_index(drop=True)
    min_class_count = int(labels.value_counts().min())
    n_splits = max(2, min(3, min_class_count))
    splitter = StratifiedKFold(n_splits=n_splits, shuffle=True, random_state=random_seed)

    search_space = {
        "traditional": (
            build_pipeline,
            [{"C": 0.5}, {"C": 1.0}, {"C": 2.0}, {"C": 5.0}],
        ),
        "naive_bayes": (
            build_naive_bayes_pipeline,
            [
                {"alpha": 0.1, "fit_prior": True},
                {"alpha": 0.25, "fit_prior": True},
                {"alpha": 0.5, "fit_prior": True},
                {"alpha": 1.0, "fit_prior": True},
                {"alpha": 0.1, "fit_prior": False},
                {"alpha": 0.5, "fit_prior": False},
            ],
        ),
        "svm": (
            build_svm_pipeline,
            [{"C": 0.25}, {"C": 0.5}, {"C": 1.0}, {"C": 2.0}],
        ),
    }

    results = {}
    for key, (builder, candidates) in search_space.items():
        trials = [
            _cross_validate_candidate(builder, params, texts, labels, splitter)
            for params in candidates
        ]
        best = max(trials, key=lambda t: (t["cv_macro_f1"], t["cv_accuracy"]))
        fitted = builder(**best["params"])
        fitted.fit(texts, labels)
        results[key] = {
            "model": fitted,
            "best_params": best["params"],
            "best_cv_macro_f1": best["cv_macro_f1"],
            "best_cv_accuracy": best["cv_accuracy"],
            "cv_folds": n_splits,
            "trials": trials,
        }
    return results

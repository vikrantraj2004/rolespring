import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import pandas as pd
import seaborn as sns
from sklearn.metrics import (
    accuracy_score,
    classification_report,
    confusion_matrix,
    precision_recall_fscore_support,
)

from ..config import CATEGORY_IDS, EVALUATION_DIR


def evaluate_predictions(
    y_true: list[str],
    y_pred: list[str],
    labels: tuple[str, ...] | list[str] = CATEGORY_IDS,
) -> dict:
    label_list = list(labels)
    report = classification_report(
        y_true,
        y_pred,
        labels=label_list,
        output_dict=True,
        zero_division=0,
    )
    precision, recall, f1, support = precision_recall_fscore_support(
        y_true,
        y_pred,
        labels=label_list,
        zero_division=0,
    )
    matrix = confusion_matrix(y_true, y_pred, labels=label_list)

    per_category = {}
    for index, category in enumerate(label_list):
        per_category[category] = {
            "precision": float(precision[index]),
            "recall": float(recall[index]),
            "f1": float(f1[index]),
            "support": int(support[index]),
        }

    return {
        "accuracy": float(accuracy_score(y_true, y_pred)),
        "macro_precision": float(report["macro avg"]["precision"]),
        "macro_recall": float(report["macro avg"]["recall"]),
        "macro_f1": float(report["macro avg"]["f1-score"]),
        "weighted_precision": float(report["weighted avg"]["precision"]),
        "weighted_recall": float(report["weighted avg"]["recall"]),
        "weighted_f1": float(report["weighted avg"]["f1-score"]),
        "labels": label_list,
        "confusion_matrix": matrix.tolist(),
        "per_category": per_category,
        "classification_report": report,
    }


def save_evaluation(
    y_true: list[str],
    y_pred: list[str],
    model_name: str,
    output_dir: str | Path = EVALUATION_DIR,
    labels: tuple[str, ...] | list[str] = CATEGORY_IDS,
) -> dict:
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    label_list = list(labels)
    metrics = evaluate_predictions(y_true, y_pred, labels=label_list)
    metrics["model_name"] = model_name

    metrics_path = output_dir / f"{model_name}_metrics.json"
    metrics_path.write_text(json.dumps(metrics, indent=2), encoding="utf-8")

    frame = pd.DataFrame(metrics["confusion_matrix"], index=label_list, columns=label_list)
    plt.figure(figsize=(10, 8))
    sns.heatmap(frame, annot=True, fmt="d", cmap="Blues")
    plt.title(f"Confusion Matrix - {model_name}")
    plt.xlabel("Predicted")
    plt.ylabel("Actual")
    plt.xticks(rotation=45, ha="right")
    plt.yticks(rotation=0)
    plt.tight_layout()
    plt.savefig(output_dir / f"{model_name}_confusion_matrix.png", dpi=160)
    plt.close()
    return metrics


def save_comparison_chart(
    comparison_rows: list[dict],
    output_dir: str | Path = EVALUATION_DIR,
) -> Path:
    """Plot Accuracy and Macro/Weighted F1 across all compared models."""
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    frame = pd.DataFrame(comparison_rows).melt(
        id_vars="model",
        value_vars=["accuracy", "macro_f1", "weighted_f1"],
        var_name="metric",
        value_name="score",
    )
    plt.figure(figsize=(10, 5))
    sns.barplot(data=frame, x="model", y="score", hue="metric")
    plt.ylim(0.0, 1.05)
    plt.title("ML vs BiLSTM Model Comparison")
    plt.xlabel("Model")
    plt.ylabel("Score")
    plt.xticks(rotation=15, ha="right")
    plt.tight_layout()
    chart_path = output_dir / "model_comparison.png"
    plt.savefig(chart_path, dpi=160)
    plt.close()
    return chart_path

# CareerAI Career-Category Classification

This module implements traditional machine learning and neural-network (BiLSTM) career-category classification for job-description text.

## Scope

- Working directory: `ai_service/career_models/` (or standalone `career_models/`).
- Canonical career categories (7): `software_engineer`, `ai_ml_engineer`, `product_manager`, `data_analyst`, `ux_ui_designer`, `consultant`, `finance_associate`.
- Shared contracts in `../shared/` (`ai_service/shared/`) are authoritative and read-only; they are never modified by this module. When `../shared/` is present, `contracts.py` loads those exact schema files directly; embedded fallback schemas are used only when running standalone outside `ai_service/`.
- FastAPI, PostgreSQL, frontend, and Express integrations are intentionally excluded; `inference/predict.py` exposes `predict()` and `CareerPredictor` for backend integration.

## Datasets

1. **Canonical cleaned dataset (`ai_service/data_pipeline/outputs/jobs_clean.jsonl`)**:
   - `training/train_models.py` uses only `../data_pipeline/outputs/jobs_clean.jsonl` (`ai_service/data_pipeline/outputs/jobs_clean.jsonl`) by default. If the canonical dataset is missing, training stops with a clear error; it never silently selects a bundled copy or synthetic data.
   - 906 schema-valid LinkedIn job records (`careerai_jobs_v1`).
   - Class distribution across the 6 active categories: `software_engineer` (644), `finance_associate` (103), `product_manager` (76), `ai_ml_engineer` (55), `data_analyst` (23), `consultant` (5).
   - `ux_ui_designer` (UX/UI Designer) has **0** records in this dataset, so models trained on `jobs_clean.jsonl` learn the 6 active categories and report `missing_categories: ["ux_ui_designer"]`.
2. **Synthetic development fixture (`data/synthetic_jobs.jsonl`)**:
   - 35 synthetic records (5 per category across all 7 categories) retained strictly for unit tests and contract verification.

## Setup & Pinned Environment

Exact training dependencies are pinned in `requirements.txt` and recorded under `training_environment` in every saved metadata file (`artifacts/*_metadata.json`, `artifacts/bilstm_config.json`, `evaluation/comparison.json`) to prevent `scikit-learn` `InconsistentVersionWarning` during unpickling:

- Python `3.12.2`
- `scikit-learn==1.9.1`, `scipy==1.18.1`, `joblib==1.4.2`
- `torch==2.4.1`, `numpy==2.1.1`, `pandas==2.2.3`
- `matplotlib==3.11.2`, `seaborn==0.13.2`, `jsonschema==4.23.0`

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate
# Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
```

If integrating into an environment with a different `scikit-learn` version, either install the pinned versions from `requirements.txt` or retrain the `.joblib` artifacts in that target environment via `train_models.py`.

## Training & Model-Selection Methodology

Run from the repository / `ai_service/` parent directory:

```bash
python -m ai_service.career_models.training.train_models
# or explicitly:
python -m ai_service.career_models.training.train_models --dataset ai_service/data_pipeline/outputs/jobs_clean.jsonl

# Explicitly use the synthetic development fixture (not for performance claims):
python -m ai_service.career_models.training.train_models --use-synthetic
```

The canonical dataset is the default. If it is missing, the command stops with a clear error. Synthetic data is used only when `--use-synthetic` is explicitly supplied; `--dataset` and `--use-synthetic` cannot be used together.

The training pipeline (`training/train_models.py`):

1. Validates every JSONL record against `job_record.schema.json`.
2. Combines job `title` and `description` and normalizes text via `preprocessing/text.py:clean_text` (preserving tokens such as `node.js`, `c++`, `c#` while stripping trailing sentence punctuation).
3. Creates one reproducible stratified 75/25 train/test split (`RANDOM_SEED = 42`): `679` train / `227` test records.
4. **Intra-family tuning (no test leakage)**:
   - Runs 3-fold `StratifiedKFold` cross-validation on the `679`-record training split only (`models/traditional.py:experiment_traditional_models`) for:
     - TF-IDF + Logistic Regression (`C` in `[0.5, 1.0, 2.0, 5.0]`, `class_weight="balanced"`) -> best `C=5.0`
     - TF-IDF + Multinomial Naive Bayes (`alpha` in `[0.1, 0.25, 0.5, 1.0]`, `fit_prior` in `[True, False]`) -> best `alpha=0.1, fit_prior=False`
     - TF-IDF + Linear SVM (`C` in `[0.25, 0.5, 1.0, 2.0]`, `class_weight="balanced"`) -> best `C=2.0`
   - Splits the `679`-record training split 75/25 into `509` train and `170` validation records (without touching the `227` held-out test records) to train `BiLSTMClassifier` (`models/bilstm.py`) with 128-d embeddings, bidirectional LSTM (`hidden_dim=128`), masked mean pooling over non-padding tokens, smoothed inverse-frequency class weights, gradient clipping, and checkpoint selection by validation macro F1.
5. **Cross-family comparison & model selection**:
   - All four trained models are evaluated on the identical `227`-record held-out test split, and `tfidf_linear_svm` is identified as the strongest candidate (`0.9780` accuracy, `0.7905` macro F1).
   - **Important evaluation caveat**: Because the same `227`-record held-out test split was used both to compare all four model families and to select the winner, the reported test metrics serve as a **comparative benchmark** rather than an independent post-selection generalization estimate. Obtaining an unbiased final estimate for the selected winner would require a separate untouched evaluation set (or nested cross-validation) after locking in the model choice.

## Evaluation Results (`jobs_clean.jsonl`, 227 test records)

| Model | Intra-Family Selection | Accuracy | Macro Precision | Macro Recall | Macro F1 | Weighted F1 |
| --- | --- | --- | --- | --- | --- | --- |
| `tfidf_linear_svm` | 3-fold CV (`C=2.0`) | **0.9780** | **0.8184** | **0.7698** | **0.7905** | **0.9750** |
| `tfidf_logistic_regression` | 3-fold CV (`C=5.0`) | 0.9648 | 0.7810 | 0.7621 | 0.7697 | 0.9625 |
| `bilstm_text_classifier` | Internal valid split (`seq_len=150, epochs=20`) | 0.9471 | 0.7635 | 0.7091 | 0.7219 | 0.9435 |
| `tfidf_naive_bayes` | 3-fold CV (`alpha=0.1, fit_prior=False`) | 0.9339 | 0.7538 | 0.6370 | 0.6440 | 0.9249 |

Generated evaluation outputs:
- `evaluation/comparison.json`
- `evaluation/model_comparison.png`
- `evaluation/<model_name>_metrics.json` (accuracy, macro/weighted & per-category precision/recall/F1/support, numeric confusion matrix)
- `evaluation/<model_name>_confusion_matrix.png`

## Prediction Interface (Backend Integration)

```python
from ai_service.career_models.inference.predict import CareerPredictor, predict

payload = {
    "text": "Build Python machine learning and deep learning production systems.",
    "language": "en",
    "top_k": 3,
}

# One-off call
result = predict(payload, model_type="svm")

# Cached predictor for FastAPI / service integration
predictor = CareerPredictor()
result = predictor.predict(payload, model_type="bilstm")
```

Supported `model_type` values:
- `"traditional"` (`tfidf_logistic_regression`)
- `"naive_bayes"` (`tfidf_naive_bayes`)
- `"svm"` (`tfidf_linear_svm`)
- `"bilstm"` (`bilstm_text_classifier`)

Inputs and outputs are validated against `prediction_input.schema.json` and `prediction_output.schema.json` from `../shared/` when present. Scores are labeled `"normalized_score"` (not calibrated probabilities) and ordered descending up to `top_k`.

Saved artifacts in `artifacts/`:
- `traditional_model.joblib`, `traditional_metadata.json`
- `naive_bayes_model.joblib`, `naive_bayes_metadata.json`
- `svm_model.joblib`, `svm_metadata.json`
- `bilstm_model.pt`, `bilstm_config.json`

## Running Tests

Run from the root directory:

```bash
python -m unittest discover -s career_models/tests -t . -v
```

## Known Limitations

- **UX/UI Designer (`ux_ui_designer`) has 0 records** in `jobs_clean.jsonl`; models trained on this dataset cannot predict `ux_ui_designer` until genuine labelled examples are collected.
- **Consultant (`consultant`) has only 5 records** total (producing 1 test sample and `0.0` F1 on that sample), and `data_analyst` has only `23` records.
- **Weak labels**: Career-category labels in `jobs_clean.jsonl` are weak labels derived from job-title keyword rules in the data pipeline, not human-verified annotations.
- **Comparative test split**: Test metrics reflect model comparison on a shared 227-record holdout split rather than an independent post-selection test set.
- **Uncalibrated scores & language scope**: Probability calibration has not been performed (`score_type="normalized_score"`), and only English preprocessing (`language="en"`) is supported.

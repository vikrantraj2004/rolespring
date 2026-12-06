from importlib import metadata as importlib_metadata
from pathlib import Path
import platform


BASE_DIR = Path(__file__).resolve().parent
SHARED_DIR = BASE_DIR.parent / "shared"
CANONICAL_DATASET_PATH = (
    BASE_DIR.parent / "data_pipeline" / "outputs" / "jobs_clean.jsonl"
)
DATA_DIR = BASE_DIR / "data"
ARTIFACTS_DIR = BASE_DIR / "artifacts"
EVALUATION_DIR = BASE_DIR / "evaluation"

RANDOM_SEED = 42
TEST_SIZE = 0.25
TOP_K_DEFAULT = 3

CATEGORY_IDS = (
    "software_engineer",
    "ai_ml_engineer",
    "product_manager",
    "data_analyst",
    "ux_ui_designer",
    "consultant",
    "finance_associate",
)

MODEL_NAMES = {
    "traditional": "tfidf_logistic_regression",
    "naive_bayes": "tfidf_naive_bayes",
    "svm": "tfidf_linear_svm",
    "bilstm": "bilstm_text_classifier",
}
MODEL_VERSIONS = {
    "traditional": "1.0.0",
    "naive_bayes": "1.0.0",
    "svm": "1.0.0",
    "bilstm": "1.0.0",
}


def get_training_environment() -> dict[str, str]:
    """Return exact Python and ML dependency versions for artifact compatibility."""
    packages = (
        "numpy",
        "pandas",
        "scipy",
        "scikit-learn",
        "torch",
        "joblib",
        "jsonschema",
        "matplotlib",
        "seaborn",
    )
    versions = {"python": platform.python_version()}
    for pkg in packages:
        try:
            versions[pkg] = importlib_metadata.version(pkg)
        except importlib_metadata.PackageNotFoundError:
            versions[pkg] = "not_installed"
    return versions

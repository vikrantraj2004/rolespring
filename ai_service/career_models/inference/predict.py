from pathlib import Path
from typing import Literal

from jsonschema import validate

from ..config import ARTIFACTS_DIR, TOP_K_DEFAULT
from ..contracts import load_schema


ModelType = Literal["traditional", "naive_bayes", "svm", "bilstm"]
SUPPORTED_MODEL_TYPES: tuple[ModelType, ...] = (
    "traditional",
    "naive_bayes",
    "svm",
    "bilstm",
)


def _validate(instance: dict, filename: str) -> None:
    validate(instance=instance, schema=load_schema(filename))


class CareerPredictor:
    """Reusable inference wrapper that caches loaded model artifacts for backend callers."""

    def __init__(self, artifacts_dir: str | Path = ARTIFACTS_DIR) -> None:
        self.artifacts_dir = Path(artifacts_dir)
        self._cache: dict[str, tuple[object, dict]] = {}

    def clear_cache(self) -> None:
        self._cache.clear()

    def _get_model(self, model_type: ModelType) -> tuple[object, dict]:
        if model_type in self._cache:
            return self._cache[model_type]

        if model_type == "traditional":
            from ..models.traditional import load_traditional

            loaded = load_traditional(self.artifacts_dir)
        elif model_type == "naive_bayes":
            from ..models.traditional import load_naive_bayes

            loaded = load_naive_bayes(self.artifacts_dir)
        elif model_type == "svm":
            from ..models.traditional import load_svm

            loaded = load_svm(self.artifacts_dir)
        elif model_type == "bilstm":
            from ..models.bilstm import load_bilstm

            loaded = load_bilstm(self.artifacts_dir)
        else:
            raise ValueError(
                f"model_type must be one of {SUPPORTED_MODEL_TYPES}, got {model_type!r}"
            )

        self._cache[model_type] = loaded
        return loaded

    def predict(
        self,
        input_payload: dict,
        model_type: ModelType = "traditional",
    ) -> dict:
        _validate(input_payload, "prediction_input.schema.json")

        text = input_payload["text"]
        top_k = input_payload.get("top_k", TOP_K_DEFAULT)
        language = input_payload.get("language", "en")
        if language != "en":
            raise ValueError("The currently trained preprocessing supports language 'en'")

        if model_type not in SUPPORTED_MODEL_TYPES:
            raise ValueError(
                f"model_type must be one of {SUPPORTED_MODEL_TYPES}, got {model_type!r}"
            )

        model, metadata = self._get_model(model_type)

        if model_type == "traditional":
            from ..models.traditional import predict_traditional

            predictions = predict_traditional(model, [text], top_k)[0]
        elif model_type in ("naive_bayes", "svm"):
            from ..models.traditional import predict_nb_or_svm

            predictions = predict_nb_or_svm(model, [text], top_k)[0]
        else:
            from ..models.bilstm import predict_bilstm

            predictions = predict_bilstm(model, metadata, [text], top_k)[0]

        output = {
            "predictions": predictions,
            "model_name": metadata["model_name"],
            "model_version": metadata["model_version"],
            "score_type": metadata["score_type"],
        }
        _validate(output, "prediction_output.schema.json")
        return output


_DEFAULT_PREDICTOR = CareerPredictor()


def predict(
    input_payload: dict,
    model_type: ModelType = "traditional",
    artifacts_dir: str | Path | None = None,
) -> dict:
    """Predict career categories without retraining.

    Args:
        input_payload: Object conforming to prediction_input.schema.json.
        model_type: One of "traditional", "naive_bayes", "svm", or "bilstm".
        artifacts_dir: Optional directory containing packaged model artifacts.

    Returns:
        Object conforming to prediction_output.schema.json.

    Raises:
        ValidationError: If input or output fails shared schema validation.
        ValueError: If model_type, language, or top_k is invalid.
        FileNotFoundError: If saved model artifacts are missing.
    """
    if artifacts_dir is not None and Path(artifacts_dir) != _DEFAULT_PREDICTOR.artifacts_dir:
        return CareerPredictor(artifacts_dir=artifacts_dir).predict(
            input_payload, model_type=model_type
        )
    return _DEFAULT_PREDICTOR.predict(input_payload, model_type=model_type)

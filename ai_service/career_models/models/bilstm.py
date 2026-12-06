import json
from collections import Counter
from pathlib import Path

import numpy as np
import torch
from sklearn.metrics import f1_score
from torch import nn
from torch.utils.data import DataLoader, Dataset

from ..config import (
    ARTIFACTS_DIR,
    CATEGORY_IDS,
    MODEL_NAMES,
    MODEL_VERSIONS,
    RANDOM_SEED,
    get_training_environment,
)
from ..preprocessing.text import clean_text


PAD_TOKEN = "<pad>"
UNK_TOKEN = "<unk>"


def build_vocabulary(texts: list[str], max_vocab_size: int = 20000) -> dict[str, int]:
    counts = Counter()
    for text in texts:
        counts.update(clean_text(text).split())

    token_to_index = {PAD_TOKEN: 0, UNK_TOKEN: 1}
    for token, _ in counts.most_common(max_vocab_size - len(token_to_index)):
        token_to_index[token] = len(token_to_index)
    return token_to_index


def encode_text(
    text: str,
    token_to_index: dict[str, int],
    sequence_length: int = 150,
) -> np.ndarray:
    tokens = clean_text(text).split()
    indices = [token_to_index.get(token, token_to_index[UNK_TOKEN]) for token in tokens]
    indices = indices[:sequence_length]
    if len(indices) < sequence_length:
        indices.extend([token_to_index[PAD_TOKEN]] * (sequence_length - len(indices)))
    return np.asarray(indices, dtype=np.int64)


class TextDataset(Dataset):
    def __init__(
        self,
        texts: list[str],
        labels: list[str],
        token_to_index: dict[str, int],
        sequence_length: int,
        label_to_index: dict[str, int],
    ):
        self.sequences = [encode_text(text, token_to_index, sequence_length) for text in texts]
        self.labels = [label_to_index[label] for label in labels]

    def __len__(self) -> int:
        return len(self.sequences)

    def __getitem__(self, index: int):
        return (
            torch.tensor(self.sequences[index], dtype=torch.long),
            torch.tensor(self.labels[index], dtype=torch.long),
        )


class BiLSTMClassifier(nn.Module):
    def __init__(
        self,
        vocab_size: int,
        num_classes: int,
        embedding_dim: int = 128,
        hidden_dim: int = 128,
        num_layers: int = 1,
        dropout: float = 0.3,
        padding_idx: int = 0,
    ):
        super().__init__()
        self.padding_idx = padding_idx
        self.embedding = nn.Embedding(
            vocab_size,
            embedding_dim,
            padding_idx=padding_idx,
        )
        self.lstm = nn.LSTM(
            embedding_dim,
            hidden_dim,
            num_layers=num_layers,
            batch_first=True,
            bidirectional=True,
            dropout=dropout if num_layers > 1 else 0.0,
        )
        self.dropout = nn.Dropout(dropout)
        self.classifier = nn.Linear(hidden_dim * 2, num_classes)

    def forward(self, sequences: torch.Tensor) -> torch.Tensor:
        embedded = self.embedding(sequences)
        outputs, _ = self.lstm(embedded)
        mask = (sequences != self.padding_idx).unsqueeze(-1).to(outputs.dtype)
        pooled = (outputs * mask).sum(dim=1) / mask.sum(dim=1).clamp(min=1.0)
        return self.classifier(self.dropout(pooled))


def train_bilstm(
    train_texts: list[str],
    train_labels: list[str],
    valid_texts: list[str],
    valid_labels: list[str],
    epochs: int = 20,
    batch_size: int = 16,
    sequence_length: int = 150,
    lr: float = 2e-3,
) -> tuple[BiLSTMClassifier, dict]:
    torch.manual_seed(RANDOM_SEED)
    np.random.seed(RANDOM_SEED)

    present_labels = set(train_labels) | set(valid_labels)
    unknown_labels = present_labels - set(CATEGORY_IDS)
    if unknown_labels:
        raise ValueError(f"Labels outside the shared category contract: {unknown_labels}")

    active_labels = tuple(label for label in CATEGORY_IDS if label in present_labels)
    if len(active_labels) < 2:
        raise ValueError("BiLSTM training requires at least two active career categories")

    label_to_index = {label: index for index, label in enumerate(active_labels)}
    token_to_index = build_vocabulary(train_texts)

    train_dataset = TextDataset(
        train_texts, train_labels, token_to_index, sequence_length, label_to_index
    )
    valid_dataset = TextDataset(
        valid_texts, valid_labels, token_to_index, sequence_length, label_to_index
    )
    train_loader = DataLoader(train_dataset, batch_size=batch_size, shuffle=True)
    valid_loader = DataLoader(valid_dataset, batch_size=batch_size, shuffle=False)

    train_counts = Counter(train_labels)
    # Smoothed inverse-frequency weighting keeps minority classes visible without destabilizing gradients.
    class_weights = torch.tensor(
        [
            np.sqrt(len(train_labels) / (len(label_to_index) * max(1, train_counts[label])))
            for label in active_labels
        ],
        dtype=torch.float32,
    )

    model = BiLSTMClassifier(
        vocab_size=len(token_to_index),
        num_classes=len(label_to_index),
        padding_idx=token_to_index[PAD_TOKEN],
    )
    criterion = nn.CrossEntropyLoss(weight=class_weights)
    optimizer = torch.optim.Adam(model.parameters(), lr=lr, weight_decay=1e-5)

    history = {
        "train_loss": [],
        "valid_loss": [],
        "valid_accuracy": [],
        "valid_macro_f1": [],
    }
    best_state = None
    best_score = (-1.0, -1.0, float("-inf"))

    for _ in range(epochs):
        model.train()
        train_loss = 0.0
        for sequences, labels in train_loader:
            optimizer.zero_grad()
            logits = model(sequences)
            loss = criterion(logits, labels)
            loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
            optimizer.step()
            train_loss += loss.item() * sequences.size(0)

        model.eval()
        valid_loss = 0.0
        y_true_val: list[int] = []
        y_pred_val: list[int] = []
        with torch.no_grad():
            for sequences, labels in valid_loader:
                logits = model(sequences)
                loss = criterion(logits, labels)
                valid_loss += loss.item() * sequences.size(0)
                preds = logits.argmax(dim=1)
                y_true_val.extend(labels.cpu().tolist())
                y_pred_val.extend(preds.cpu().tolist())

        avg_valid_loss = valid_loss / len(valid_dataset)
        valid_accuracy = float(
            sum(int(t == p) for t, p in zip(y_true_val, y_pred_val)) / len(valid_dataset)
        )
        valid_macro_f1 = float(
            f1_score(y_true_val, y_pred_val, average="macro", zero_division=0)
        )

        history["train_loss"].append(train_loss / len(train_dataset))
        history["valid_loss"].append(avg_valid_loss)
        history["valid_accuracy"].append(valid_accuracy)
        history["valid_macro_f1"].append(valid_macro_f1)

        score = (valid_macro_f1, valid_accuracy, -avg_valid_loss)
        if score > best_score:
            best_score = score
            best_state = {
                key: value.detach().cpu().clone() for key, value in model.state_dict().items()
            }

    if best_state is not None:
        model.load_state_dict(best_state)

    artifact = {
        "token_to_index": token_to_index,
        "label_to_index": label_to_index,
        "trained_categories": list(active_labels),
        "missing_categories": [c for c in CATEGORY_IDS if c not in active_labels],
        "sequence_length": sequence_length,
        "architecture": {
            "vocab_size": len(token_to_index),
            "num_classes": len(label_to_index),
            "embedding_dim": 128,
            "hidden_dim": 128,
            "num_layers": 1,
            "dropout": 0.3,
            "padding_idx": token_to_index[PAD_TOKEN],
            "pooling": "masked_mean",
        },
        "history": history,
    }
    return model, artifact


def save_bilstm(
    model: BiLSTMClassifier,
    artifact: dict,
    artifacts_dir: str | Path = ARTIFACTS_DIR,
) -> dict:
    artifacts_dir = Path(artifacts_dir)
    artifacts_dir.mkdir(parents=True, exist_ok=True)
    weights_path = artifacts_dir / "bilstm_model.pt"
    config_path = artifacts_dir / "bilstm_config.json"

    torch.save(model.state_dict(), weights_path)
    metadata = {
        "model_name": MODEL_NAMES["bilstm"],
        "model_version": MODEL_VERSIONS["bilstm"],
        "score_type": "normalized_score",
        "weights_file": weights_path.name,
        "token_to_index": artifact["token_to_index"],
        "label_to_index": artifact["label_to_index"],
        "trained_categories": artifact.get(
            "trained_categories", list(artifact["label_to_index"].keys())
        ),
        "missing_categories": artifact.get("missing_categories", []),
        "sequence_length": artifact["sequence_length"],
        "architecture": artifact["architecture"],
        "preprocessing": {
            "text_cleaner": "preprocessing/text.py:clean_text",
            "padding": "post_truncate",
            "max_sequence_length": artifact["sequence_length"],
        },
        "training_history": artifact["history"],
        "training_environment": get_training_environment(),
    }
    config_path.write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    return metadata


def load_bilstm(artifacts_dir: str | Path = ARTIFACTS_DIR) -> tuple[BiLSTMClassifier, dict]:
    artifacts_dir = Path(artifacts_dir)
    config_path = artifacts_dir / "bilstm_config.json"
    weights_path = artifacts_dir / "bilstm_model.pt"
    if not config_path.is_file() or not weights_path.is_file():
        raise FileNotFoundError(
            "BiLSTM artifacts are missing. Train the model before inference."
        )

    metadata = json.loads(config_path.read_text(encoding="utf-8"))
    architecture = metadata["architecture"]
    model = BiLSTMClassifier(
        vocab_size=architecture["vocab_size"],
        num_classes=architecture["num_classes"],
        embedding_dim=architecture["embedding_dim"],
        hidden_dim=architecture["hidden_dim"],
        num_layers=architecture["num_layers"],
        dropout=architecture["dropout"],
        padding_idx=architecture["padding_idx"],
    )
    model.load_state_dict(torch.load(weights_path, map_location="cpu", weights_only=True))
    model.eval()
    return model, metadata


def predict_bilstm(
    model: BiLSTMClassifier,
    metadata: dict,
    texts: list[str],
    top_k: int = 3,
) -> list[list[dict]]:
    if not texts:
        raise ValueError("texts must contain at least one item")
    if not 1 <= top_k <= len(CATEGORY_IDS):
        raise ValueError(f"top_k must be between 1 and {len(CATEGORY_IDS)}")

    token_to_index = metadata["token_to_index"]
    label_to_index = metadata["label_to_index"]
    index_to_label = {int(index): label for label, index in label_to_index.items()}
    sequences = np.asarray(
        [
            encode_text(text, token_to_index, metadata["sequence_length"])
            for text in texts
        ],
        dtype=np.int64,
    )

    with torch.no_grad():
        probabilities = torch.softmax(model(torch.tensor(sequences)), dim=1).cpu().numpy()

    limit = min(top_k, len(label_to_index))
    results = []
    for row in probabilities:
        indices = np.argsort(row)[::-1][:limit]
        results.append(
            [
                {"career_category_id": index_to_label[int(index)], "score": float(row[index])}
                for index in indices
            ]
        )
    return results

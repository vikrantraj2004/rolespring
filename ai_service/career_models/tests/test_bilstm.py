import unittest

import numpy as np
import torch

from ..models.bilstm import (
    BiLSTMClassifier,
    build_vocabulary,
    encode_text,
    predict_bilstm,
    train_bilstm,
)


class BiLSTMTests(unittest.TestCase):
    def test_vocabulary_and_fixed_sequence_encoding(self):
        vocabulary = build_vocabulary(["python machine learning", "sql analysis"])
        sequence = encode_text("python unknown skill", vocabulary, sequence_length=8)

        self.assertEqual(sequence.shape, (8,))
        self.assertEqual(sequence.dtype, np.int64)
        self.assertEqual(sequence[-1], vocabulary["<pad>"])

    def test_bilstm_returns_one_logit_per_category(self):
        model = BiLSTMClassifier(vocab_size=20, num_classes=7)
        sequences = torch.ones((2, 10), dtype=torch.long)
        logits = model(sequences)

        self.assertEqual(tuple(logits.shape), (2, 7))

    def test_bilstm_trains_on_subset_of_categories_without_zero_division(self):
        train_texts = [
            "Python machine learning models",
            "Deep learning neural networks",
            "Build React TypeScript web apps",
            "Backend Go microservices APIs",
        ]
        train_labels = [
            "ai_ml_engineer",
            "ai_ml_engineer",
            "software_engineer",
            "software_engineer",
        ]
        valid_texts = ["Train PyTorch ML model", "Java backend engineer"]
        valid_labels = ["ai_ml_engineer", "software_engineer"]

        model, artifact = train_bilstm(
            train_texts,
            train_labels,
            valid_texts,
            valid_labels,
            epochs=2,
            batch_size=2,
            sequence_length=16,
        )
        preds = predict_bilstm(model, artifact, ["PyTorch machine learning"], top_k=3)[0]
        self.assertEqual(len(preds), 2)
        self.assertIn("ux_ui_designer", artifact["missing_categories"])


if __name__ == "__main__":
    unittest.main()

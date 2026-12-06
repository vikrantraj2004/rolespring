"""Lazy-singleton SentenceTransformer loader and cached taxonomy embeddings.

Loads ``sentence-transformers/all-MiniLM-L6-v2`` once as a lazy singleton and
caches L2-normalized taxonomy embeddings. If the OS environment blocks PyTorch
native DLLs (e.g., Windows Application Control WinError 4551) or
sentence-transformers is unavailable, falls back transparently to an L2-normalized
scikit-learn TF-IDF cosine backend and records the active backend name.
"""

from __future__ import annotations

import threading
from collections import OrderedDict
from typing import Sequence

import numpy as np

from ..config import EMBEDDING_MODEL_NAME
from ..exceptions import EmbeddingModelError
from ..normalization.taxonomy import SkillTaxonomy, load_taxonomy

_MODEL_LOCK = threading.Lock()
_EMBEDDING_MODEL = None
_ACTIVE_EMBEDDING_BACKEND: str = ""

_TAXONOMY_CACHE_LOCK = threading.Lock()
_TAXONOMY_EMBEDDING_CACHE: dict[tuple[str, tuple[str, ...]], np.ndarray] = {}

_PHRASE_CACHE_LOCK = threading.Lock()
_PHRASE_VECTOR_CACHE: OrderedDict[str, tuple[float, ...]] = OrderedDict()
_PHRASE_CACHE_MAXSIZE: int = 16384


class _TfidfFallbackModel:
    """Deterministic L2-normalized TF-IDF vector space fallback when torch is blocked."""

    def __init__(self, corpus: Sequence[str]) -> None:
        from sklearn.feature_extraction.text import TfidfVectorizer

        self._word_vec = TfidfVectorizer(
            lowercase=True,
            ngram_range=(1, 2),
            sublinear_tf=True,
            norm="l2",
        )
        self._char_vec = TfidfVectorizer(
            lowercase=True,
            analyzer="char_wb",
            ngram_range=(3, 5),
            sublinear_tf=True,
            norm="l2",
        )
        self._word_vec.fit(corpus)
        self._char_vec.fit(corpus)

    def encode(
        self,
        texts: Sequence[str],
        *,
        convert_to_numpy: bool = True,
        normalize_embeddings: bool = True,
        show_progress_bar: bool = False,
    ) -> np.ndarray:
        del convert_to_numpy, show_progress_bar
        w = self._word_vec.transform(texts).toarray().astype(np.float32)
        c = self._char_vec.transform(texts).toarray().astype(np.float32)
        combined = np.hstack([0.75 * w, 0.25 * c]).astype(np.float32)
        if normalize_embeddings and combined.size > 0:
            norms = np.linalg.norm(combined, axis=1, keepdims=True)
            norms = np.where(norms == 0.0, 1.0, norms)
            combined = combined / norms
        return combined


def _build_fallback_corpus(taxonomy: SkillTaxonomy) -> list[str]:
    corpus: list[str] = []
    for entry in taxonomy.entries:
        corpus.append(entry.embedding_text())
        corpus.append(entry.canonical_name)
        corpus.extend(entry.aliases)
    return corpus


def get_embedding_model(taxonomy: SkillTaxonomy | None = None):
    """Load the embedding model once (thread-safe lazy singleton)."""
    global _EMBEDDING_MODEL, _ACTIVE_EMBEDDING_BACKEND
    if _EMBEDDING_MODEL is None:
        with _MODEL_LOCK:
            if _EMBEDDING_MODEL is None:
                try:
                    from sentence_transformers import SentenceTransformer

                    _EMBEDDING_MODEL = SentenceTransformer(EMBEDDING_MODEL_NAME)
                    _ACTIVE_EMBEDDING_BACKEND = EMBEDDING_MODEL_NAME
                except (ImportError, OSError):
                    tax = taxonomy or load_taxonomy()
                    _EMBEDDING_MODEL = _TfidfFallbackModel(_build_fallback_corpus(tax))
                    _ACTIVE_EMBEDDING_BACKEND = "fallback:tfidf_word_char_cosine"
                except Exception as exc:  # pragma: no cover - defensive guard
                    raise EmbeddingModelError(
                        f"Failed to load embedding model '{EMBEDDING_MODEL_NAME}': {exc}"
                    ) from exc
    return _EMBEDDING_MODEL


def get_active_embedding_backend() -> str:
    """Return the identifier of the active embedding backend."""
    get_embedding_model()
    return _ACTIVE_EMBEDDING_BACKEND


def encode_texts(texts: Sequence[str], *, batch_size: int = 64) -> np.ndarray:
    """Encode a sequence of strings into L2-normalized float32 embeddings in batches."""
    if not texts:
        return np.empty((0, 0), dtype=np.float32)
    model = get_embedding_model()
    try:
        try:
            vectors = model.encode(
                list(texts),
                batch_size=batch_size,
                convert_to_numpy=True,
                normalize_embeddings=True,
                show_progress_bar=False,
            )
        except TypeError:
            # Fallback/mocked models may not accept batch_size kwarg
            vectors = model.encode(
                list(texts),
                convert_to_numpy=True,
                normalize_embeddings=True,
                show_progress_bar=False,
            )
        return np.asarray(vectors, dtype=np.float32)
    except Exception as exc:  # pragma: no cover - defensive runtime guard
        raise EmbeddingModelError(f"Failed to encode texts: {exc}") from exc


def warm_phrase_cache(texts: Sequence[str], *, batch_size: int = 64) -> int:
    """Batch-encode and cache embeddings for all uncached phrases. Returns count encoded."""
    uncached: list[str] = []
    seen: set[str] = set()
    with _PHRASE_CACHE_LOCK:
        for text in texts:
            if text and text not in seen and text not in _PHRASE_VECTOR_CACHE:
                seen.add(text)
                uncached.append(text)

    if not uncached:
        return 0

    matrix = encode_texts(uncached, batch_size=batch_size)
    with _PHRASE_CACHE_LOCK:
        for text, vec in zip(uncached, matrix):
            _PHRASE_VECTOR_CACHE[text] = tuple(float(x) for x in vec)
            _PHRASE_VECTOR_CACHE.move_to_end(text)
        while len(_PHRASE_VECTOR_CACHE) > _PHRASE_CACHE_MAXSIZE:
            _PHRASE_VECTOR_CACHE.popitem(last=False)
    return len(uncached)


def encode_single_cached(text: str) -> tuple[float, ...]:
    """Cached normalized embedding for an individual surface/phrase string."""
    with _PHRASE_CACHE_LOCK:
        cached = _PHRASE_VECTOR_CACHE.get(text)
        if cached is not None:
            _PHRASE_VECTOR_CACHE.move_to_end(text)
            return cached

    vec = encode_texts([text])[0]
    tup = tuple(float(x) for x in vec)
    with _PHRASE_CACHE_LOCK:
        _PHRASE_VECTOR_CACHE[text] = tup
        _PHRASE_VECTOR_CACHE.move_to_end(text)
        while len(_PHRASE_VECTOR_CACHE) > _PHRASE_CACHE_MAXSIZE:
            _PHRASE_VECTOR_CACHE.popitem(last=False)
    return tup


def get_taxonomy_embeddings(taxonomy: SkillTaxonomy | None = None) -> np.ndarray:
    """Pre-compute and cache L2-normalized embeddings for all taxonomy skills.

    Returns an array of shape ``(num_skills, embedding_dim)``.
    """
    tax = taxonomy or load_taxonomy()
    cache_key = (tax.schema_version, tax.skill_ids)

    cached = _TAXONOMY_EMBEDDING_CACHE.get(cache_key)
    if cached is not None:
        return cached

    with _TAXONOMY_CACHE_LOCK:
        cached = _TAXONOMY_EMBEDDING_CACHE.get(cache_key)
        if cached is not None:
            return cached

        descriptions = [entry.embedding_text() for entry in tax.entries]
        matrix = encode_texts(descriptions)
        _TAXONOMY_EMBEDDING_CACHE[cache_key] = matrix
        return matrix


def semantic_search_taxonomy(
    query: str,
    taxonomy: SkillTaxonomy | None = None,
) -> tuple[str, float] | None:
    """Return ``(best_skill_id, cosine_similarity)`` for ``query`` against taxonomy."""
    tax = taxonomy or load_taxonomy()
    tax_matrix = get_taxonomy_embeddings(tax)
    if tax_matrix.size == 0:
        return None

    query_vec = np.asarray(encode_single_cached(query), dtype=np.float32)
    if query_vec.shape[0] != tax_matrix.shape[1]:
        return None
    scores = tax_matrix @ query_vec
    best_idx = int(np.argmax(scores))
    best_score = float(np.clip(scores[best_idx], 0.0, 1.0))
    return tax.entries[best_idx].skill_id, best_score


def taxonomy_pairwise_similarity(
    skill_id_a: str,
    skill_id_b: str,
    taxonomy: SkillTaxonomy | None = None,
) -> float:
    """Compute cosine similarity between two canonical skills in the taxonomy."""
    tax = taxonomy or load_taxonomy()
    tax_matrix = get_taxonomy_embeddings(tax)
    idx_map = {entry.skill_id: idx for idx, entry in enumerate(tax.entries)}
    idx_a = idx_map.get(skill_id_a)
    idx_b = idx_map.get(skill_id_b)
    if idx_a is None or idx_b is None:
        return 0.0
    score = float(np.dot(tax_matrix[idx_a], tax_matrix[idx_b]))
    return float(np.clip(score, 0.0, 1.0))

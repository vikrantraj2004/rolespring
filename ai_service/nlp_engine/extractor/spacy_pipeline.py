"""Lazy-singleton spaCy NLP pipeline and candidate span extraction.

Loads spaCy (``en_core_web_sm`` with ``spacy.blank("en")`` fallback) once as a
lazy singleton. If spaCy native DLLs are blocked by OS policy or unavailable,
provides a deterministic regex-based token/sentence fallback preserving exact
character offsets and special tech tokens (e.g. ``Node.js``, ``React.js``,
``C++``, ``C#``, ``CI/CD``, ``A/B``).
"""

from __future__ import annotations

import re
import threading
from dataclasses import dataclass
from typing import Any, Iterator

_SPACY_LOCK = threading.Lock()
_NLP_PIPELINE: Any = None
_ACTIVE_SPACY_MODEL: str = ""

_SPECIAL_ORTH_TOKENS: tuple[str, ...] = (
    "Node.js",
    "node.js",
    "React.js",
    "react.js",
    "Next.js",
    "next.js",
    "C++",
    "c++",
    "C#",
    "c#",
    ".NET",
    ".net",
    "CI/CD",
    "ci/cd",
    "A/B",
    "a/b",
    "scikit-learn",
    "Scikit-learn",
)

_SEGMENT_SPLIT_RE = re.compile(r"[,;\n|/•·]+")
_WHITESPACE_COLLAPSE_RE = re.compile(r"\s+")
_TRIM_LEADING_CHARS = set(" \t\r\n.,;:!?()[]{}<>\"'•·-–—/\\|")
_TRIM_TRAILING_CHARS = set(" \t\r\n.,;:!?()[]{}<>\"'•·-–—/\\|")


def clean_span_bounds(
    text: str,
    start_char: int,
    end_char: int,
) -> tuple[str, int, int]:
    """Strip boundary whitespace/punctuation and collapse internal whitespace.

    Preserves skill-significant trailing/leading characters such as ``+`` (``C++``),
    ``#`` (``C#``), and leading ``.`` in ``.NET``. Keeps ``start_char`` and
    ``end_char`` strictly aligned with the trimmed slice in ``text``.
    """
    s = max(0, start_char)
    e = min(len(text), end_char)
    while s < e:
        ch = text[s]
        if ch in _TRIM_LEADING_CHARS:
            # Preserve leading '.' for '.NET' / '.net'
            if ch == "." and text[s : s + 4].lower() == ".net":
                break
            s += 1
        else:
            break
    while e > s:
        ch = text[e - 1]
        if ch in _TRIM_TRAILING_CHARS:
            e -= 1
        else:
            break
    raw_slice = text[s:e]
    cleaned = _WHITESPACE_COLLAPSE_RE.sub(" ", raw_slice).strip()
    return cleaned, s, e

# Fallback tokenizer regex preserving special tech tokens with punctuation
_FALLBACK_TOKEN_RE = re.compile(
    r"(?:Node\.js|React\.js|Next\.js|scikit-learn|CI/CD|A/B|C\+\+|C#|\.NET)"
    r"|[A-Za-z0-9_]+(?:[-'][A-Za-z0-9_]+)*"
    r"|\n+"
    r"|\s+"
    r"|[^\w\s]",
    re.IGNORECASE,
)
_SENTENCE_SPLIT_RE = re.compile(r"[^.!?\n]+(?:[.!?]+|\n|$)")


@dataclass(frozen=True)
class CandidateSpan:
    """A candidate text span with exact character offsets in the source document."""

    text: str
    start_char: int
    end_char: int
    source_kind: str  # "ngram" | "noun_chunk" | "list_item"


class _FallbackToken:
    def __init__(self, text: str, idx: int) -> None:
        self.text = text
        self.idx = idx
        self.is_space = text.isspace()
        self.is_punct = (not self.is_space) and all(not ch.isalnum() for ch in text)


class _FallbackSpan:
    def __init__(self, text: str, start_char: int, end_char: int) -> None:
        self.text = text
        self.start_char = start_char
        self.end_char = end_char


class _FallbackDoc:
    """Lightweight spaCy-Doc-compatible container for environments where spaCy DLLs are blocked."""

    def __init__(self, text: str) -> None:
        self._text = text
        # Mirror spaCy tokenization: omit horizontal single-space tokens (keep newlines)
        self._tokens = [
            _FallbackToken(m.group(0), m.start())
            for m in _FALLBACK_TOKEN_RE.finditer(text)
            if not (m.group(0).isspace() and "\n" not in m.group(0))
        ]
        self._sents = [
            _FallbackSpan(m.group(0), m.start(), m.end())
            for m in _SENTENCE_SPLIT_RE.finditer(text)
            if m.group(0).strip()
        ]

    def __iter__(self) -> Iterator[_FallbackToken]:
        return iter(self._tokens)

    def __getitem__(self, key: slice) -> _FallbackSpan:
        toks = self._tokens[key]
        if not toks:
            return _FallbackSpan("", 0, 0)
        start = toks[0].idx
        end = toks[-1].idx + len(toks[-1].text)
        return _FallbackSpan(self._text[start:end], start, end)

    @property
    def sents(self) -> list[_FallbackSpan]:
        return self._sents

    def has_annotation(self, name: str) -> bool:
        del name
        return False


class _FallbackPipeline:
    def __call__(self, text: str) -> _FallbackDoc:
        return _FallbackDoc(text)


def get_spacy_nlp() -> Any:
    """Load spaCy pipeline once (en_core_web_sm -> blank('en') -> regex fallback)."""
    global _NLP_PIPELINE, _ACTIVE_SPACY_MODEL
    if _NLP_PIPELINE is None:
        with _SPACY_LOCK:
            if _NLP_PIPELINE is None:
                try:
                    import spacy
                    from spacy.symbols import ORTH

                    try:
                        nlp = spacy.load("en_core_web_sm")
                        _ACTIVE_SPACY_MODEL = "spacy:en_core_web_sm"
                    except OSError:
                        nlp = spacy.blank("en")
                        nlp.add_pipe("sentencizer")
                        _ACTIVE_SPACY_MODEL = "spacy:blank_en"

                    for special in _SPECIAL_ORTH_TOKENS:
                        nlp.tokenizer.add_special_case(special, [{ORTH: special}])

                    _NLP_PIPELINE = nlp
                except (ImportError, OSError):
                    _NLP_PIPELINE = _FallbackPipeline()
                    _ACTIVE_SPACY_MODEL = "fallback:regex_tokenizer"
    return _NLP_PIPELINE


def get_active_spacy_model_name() -> str:
    """Return the loaded tokenizer/NLP backend identifier."""
    get_spacy_nlp()
    return _ACTIVE_SPACY_MODEL


def extract_evidence_snippet(
    text: str,
    start_char: int,
    end_char: int,
    *,
    doc: Any = None,
    max_length: int = 160,
) -> str:
    """Build a readable evidence snippet around ``text[start_char:end_char]``.

    Prefers the containing sentence when concise; otherwise takes a bounded
    character window centered on the matched span.
    """
    matched = text[start_char:end_char]
    if doc is not None:
        for sent in doc.sents:
            if sent.start_char <= start_char and end_char <= sent.end_char:
                sent_text = " ".join(sent.text.strip().split())
                if sent_text and len(sent_text) <= max_length and matched in sent_text:
                    return sent_text
                break

    half_window = max(30, (max_length - len(matched)) // 2)
    win_start = max(0, start_char - half_window)
    win_end = min(len(text), end_char + half_window)

    if win_start > 0:
        next_space = text.find(" ", win_start, start_char)
        if next_space != -1:
            win_start = next_space + 1
    if win_end < len(text):
        prev_space = text.rfind(" ", end_char, win_end)
        if prev_space != -1:
            win_end = prev_space

    snippet = " ".join(text[win_start:win_end].strip().split())
    if win_start > 0:
        snippet = f"...{snippet}"
    if win_end < len(text):
        snippet = f"{snippet}..."
    return snippet or matched


def generate_candidate_spans(text: str, max_ngram: int = 4) -> tuple[Any, list[CandidateSpan]]:
    """Tokenize ``text`` and generate candidate spans for matching.

    Produces:
    - Token-aligned n-grams (1..max_ngram) for exact/alias/fuzzy/unmapped scanning.
    - spaCy noun chunks (when dependency parser is available).
    - Delimiter-separated list items (for comma/bullet/pipe skill lists).
    """
    nlp = get_spacy_nlp()
    doc = nlp(text)
    candidates: list[CandidateSpan] = []

    # Drop horizontal-only whitespace tokens so double spaces do not split n-grams
    # differently across spaCy vs regex fallback, while keeping newline tokens to block line-crossing.
    tokens = [t for t in doc if not (t.is_space and "\n" not in t.text)]
    n_tokens = len(tokens)
    for i in range(n_tokens):
        if tokens[i].is_space or tokens[i].is_punct:
            continue
        for length in range(1, max_ngram + 1):
            j = i + length
            if j > n_tokens:
                break
            span_tokens = tokens[i:j]
            if any(t.is_space for t in span_tokens):
                break
            if any(t.text in {",", ";", ".", ":", "(", ")", "[", "]", "|", "/"} for t in span_tokens):
                break
            raw_start = tokens[i].idx
            raw_end = tokens[j - 1].idx + len(tokens[j - 1].text)
            cleaned_text, s_char, e_char = clean_span_bounds(text, raw_start, raw_end)
            if cleaned_text:
                candidates.append(
                    CandidateSpan(
                        text=cleaned_text,
                        start_char=s_char,
                        end_char=e_char,
                        source_kind="ngram",
                    )
                )

    if doc.has_annotation("DEP"):
        for chunk in doc.noun_chunks:
            chunk_tokens = [t for t in chunk if not t.is_space]
            while chunk_tokens and chunk_tokens[0].pos_ in {"DET", "PRON"}:
                chunk_tokens.pop(0)
            if chunk_tokens:
                raw_start = chunk_tokens[0].idx
                raw_end = chunk_tokens[-1].idx + len(chunk_tokens[-1].text)
                # Do not bridge noun chunks across blank lines / paragraph breaks
                if "\n\n" in text[raw_start:raw_end]:
                    continue
                chunk_text, start_char, end_char = clean_span_bounds(text, raw_start, raw_end)
                if chunk_text:
                    candidates.append(
                        CandidateSpan(
                            text=chunk_text,
                            start_char=start_char,
                            end_char=end_char,
                            source_kind="noun_chunk",
                        )
                    )

    cursor = 0
    for match in _SEGMENT_SPLIT_RE.finditer(text):
        seg_start, seg_end = cursor, match.start()
        cursor = match.end()
        _append_trimmed_segment(text, seg_start, seg_end, candidates)
    _append_trimmed_segment(text, cursor, len(text), candidates)

    return doc, candidates


def _append_trimmed_segment(
    text: str,
    seg_start: int,
    seg_end: int,
    out: list[CandidateSpan],
) -> None:
    if not text[seg_start:seg_end].strip():
        return
    while True:
        stripped = text[seg_start:seg_end].strip()
        if not stripped or ":" not in stripped:
            break
        prefix, rest = stripped.split(":", 1)
        if (
            len(prefix) > 30
            or rest.startswith("//")
            or (prefix[-1:].isdigit() and rest[:1].isdigit())
        ):
            break
        colon_offset = text[seg_start:seg_end].find(":")
        if colon_offset == -1:
            break
        seg_start = seg_start + colon_offset + 1

    cleaned, clean_start, clean_end = clean_span_bounds(text, seg_start, seg_end)
    if cleaned and 1 <= len(cleaned.split()) <= 4:
        out.append(
            CandidateSpan(
                text=cleaned,
                start_char=clean_start,
                end_char=clean_end,
                source_kind="list_item",
            )
        )

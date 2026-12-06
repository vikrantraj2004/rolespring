import re
import unicodedata


_WHITESPACE_RE = re.compile(r"\s+")
_NON_WORD_RE = re.compile(r"[^\w.+#-]+", flags=re.UNICODE)
_EDGE_PUNCT_RE = re.compile(r"(?:(?<=\s)|^)[.-]+|[.-]+(?=\s|$)")


def clean_text(text: str) -> str:
    """Normalize text while retaining common programming skill tokens."""
    if not isinstance(text, str):
        raise TypeError("text must be a string")

    normalized = unicodedata.normalize("NFKC", text).lower()
    normalized = _WHITESPACE_RE.sub(" ", normalized)
    normalized = _NON_WORD_RE.sub(" ", normalized)
    normalized = _EDGE_PUNCT_RE.sub(" ", normalized)
    return _WHITESPACE_RE.sub(" ", normalized).strip()


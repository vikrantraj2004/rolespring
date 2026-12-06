"""Minimal, deterministic text/field normalisation for downstream NLP and ML.

Only transformations that remove scraping artefacts are applied (HTML entities,
odd whitespace). Wording, casing, punctuation and line structure are preserved.
"""
from __future__ import annotations

import html
import re
from datetime import date

_ZERO_WIDTH = dict.fromkeys(map(ord, "\u200b\u200c\u200d\ufeff"), None)
_WORD = re.compile(r"[A-Za-z']+")
_ENGLISH_STOPWORDS = frozenset(
    "the and of to in a for with on is are as be will you we our your or by an at from that this have has it "
    "their they not can all more other such who which within also".split()
)


def clean_text(value: object) -> str:
    """Unescape HTML entities, normalise newlines/NBSP/zero-width chars, trim line ends.

    Keeps paragraph structure (max one blank line). Returns '' for None."""
    if value is None:
        return ""
    s = str(value)
    for _ in range(2):  # handle double-escaped entities such as '&amp;amp;'
        unescaped = html.unescape(s)
        if unescaped == s:
            break
        s = unescaped
    s = s.translate(_ZERO_WIDTH).replace("\u00a0", " ").replace("\r\n", "\n").replace("\r", "\n")
    s = "\n".join(line.rstrip() for line in s.split("\n"))
    return re.sub(r"\n{3,}", "\n\n", s).strip()


def clean_title(value: object) -> str:
    """clean_text plus collapsing all whitespace to single spaces."""
    return re.sub(r"\s+", " ", clean_text(value)).strip()


def dedup_key_text(value: str) -> str:
    """Case/whitespace-insensitive form used only for duplicate detection."""
    return re.sub(r"\s+", " ", value).strip().lower()


def detect_language(text: str, min_tokens: int = 30, min_ratio: float = 0.2, undetermined: str = "und") -> str:
    """Return 'en' only when the text is clearly English by stopword ratio, else 'und'.

    This is a conservative heuristic, not a general language identifier: it never
    guesses a language other than English."""
    tokens = _WORD.findall(text.lower())
    if len(tokens) < min_tokens:
        return undetermined
    ratio = sum(t in _ENGLISH_STOPWORDS for t in tokens) / len(tokens)
    return "en" if ratio >= min_ratio else undetermined


def map_experience_level(source_level: object, mapping: dict[str, str]) -> tuple[str, bool]:
    """Map the source seniority label to the contract enum.

    Returns (value, was_mapped). Unmapped/missing labels become 'unknown' with was_mapped=False."""
    if isinstance(source_level, str) and source_level in mapping:
        return mapping[source_level], True
    return "unknown", False


def parse_iso_date(value: object) -> str | None:
    """Return 'YYYY-MM-DD' if value is a valid ISO date string, else None."""
    if not isinstance(value, str):
        return None
    try:
        return date.fromisoformat(value.strip()[:10]).isoformat()
    except ValueError:
        return None


def valid_http_url(value: object) -> str | None:
    if isinstance(value, str) and re.match(r"^https?://\S+$", value.strip()):
        return value.strip()
    return None

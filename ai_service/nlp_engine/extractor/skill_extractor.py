"""Skill extraction pipeline for resumes and job descriptions."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Literal

from ..config import (
    COMMON_ENGLISH_NON_SKILL_WORDS,
    GENERIC_MODIFIER_WORDS,
    KNOWN_UNMAPPED_SKILL_TERMS,
    NON_ENGLISH_FUNCTION_WORDS,
    NON_SKILL_STOPWORDS,
    NON_TECH_ACRONYMS,
    NON_TECH_MIXEDCASE,
    PIPELINE_VERSION,
    SEMANTIC_CLAUSE_BLOCK_WORDS,
    SEMANTIC_EXTRACTION_THRESHOLD,
)
from ..exceptions import InputValidationError
from ..normalization.normalizer import (
    InternalMatchMethod,
    NormalizationResult,
    _is_technical_single_token,
    normalize_skill_internal,
)
from ..normalization.taxonomy import SkillTaxonomy, load_taxonomy, normalize_surface
from ..schemas import validate_payload
from .spacy_pipeline import (
    CandidateSpan,
    extract_evidence_snippet,
    generate_candidate_spans,
)

DocumentType = Literal["resume", "job_description"]

_TECH_PUNCT_RE = re.compile(
    r"^(?:[A-Za-z][A-Za-z0-9]*(?:\+\+|#)|\.[A-Z]{2,5}|[A-Za-z0-9]+\.(?:js|py|net|io)|[A-Z]{2,4}/[A-Z]{2,4})$",
    re.IGNORECASE,
)
_CAMEL_CASE_RE = re.compile(r"^[A-Za-z]*[a-z][A-Z][A-Za-z0-9]*$")
_ACRONYM_RE = re.compile(r"^[A-Z][A-Z0-9]{1,5}$")

_METHOD_PRIORITY: dict[InternalMatchMethod, int] = {
    "exact": 4,
    "alias": 3,
    "fuzzy": 2,
    "semantic": 1,
}


@dataclass(frozen=True)
class _SpanMatch:
    norm: NormalizationResult
    span: CandidateSpan
    evidence: str


def _overlaps_any(span: CandidateSpan, occupied: list[tuple[int, int]]) -> bool:
    for occ_start, occ_end in occupied:
        if span.start_char < occ_end and span.end_char > occ_start:
            return True
    return False


def _is_better_match(candidate: _SpanMatch, existing: _SpanMatch) -> bool:
    cand_prio = _METHOD_PRIORITY[candidate.norm.internal_method]
    curr_prio = _METHOD_PRIORITY[existing.norm.internal_method]
    if cand_prio != curr_prio:
        return cand_prio > curr_prio
    return candidate.norm.confidence > existing.norm.confidence


def _is_ambiguous_short_measure(text: str, span: CandidateSpan, res: NormalizationResult) -> bool:
    """Guard 2-letter lowercase aliases (e.g., 'ml') against measurement false positives like '500 ml'."""
    if len(span.text.strip()) <= 2 and span.text.islower() and res.internal_method == "alias":
        prefix = text[max(0, span.start_char - 12) : span.start_char].rstrip()
        if prefix and prefix[-1].isdigit():
            return True
    return False


def _is_data_driven_technical_term(raw: str, norm_text: str, taxonomy: SkillTaxonomy) -> bool:
    """Data-driven heuristic detecting unmapped technical tokens without a hardcoded skill list.

    Matches single tokens exhibiting:
    1. Technical punctuation (e.g., C++, C#, .NET, Next.js, CI/CD, UI/UX)
    2. Mixed/CamelCase identifiers (e.g., PyTorch, FastAPI, GraphQL, LangChain)
    3. Uppercase technical acronyms of 2-6 chars (e.g., AWS, ETL, LLM, REST, API)
    Excludes taxonomy entries, stopwords, and generic corporate/geo acronyms.
    """
    if " " in raw or "\t" in raw or "\n" in raw:
        return False
    if len(raw) < 2 or len(raw) > 32:
        return False
    if not any(ch.isalpha() for ch in raw):
        return False
    if norm_text in NON_SKILL_STOPWORDS or norm_text in NON_TECH_MIXEDCASE:
        return False
    if norm_text in taxonomy.exact_map or norm_text in taxonomy.alias_map or norm_text in taxonomy.by_id:
        return False
    if raw.upper() in NON_TECH_ACRONYMS:
        return False
    if "http" in norm_text or "www." in norm_text or "@" in raw:
        return False

    if _TECH_PUNCT_RE.match(raw):
        return norm_text not in {"and/or", "yes/no", "he/she", "his/her", "day/night", "on/off"}
    if _CAMEL_CASE_RE.match(raw):
        return True
    if _ACRONYM_RE.match(raw) and any(ch.isalpha() for ch in raw):
        return True
    return False


_ALPHA_WORD_RE = re.compile(r"[A-Za-zÀ-ÿ]+")


def _is_non_english_sentence(snippet: str) -> bool:
    """Detect clearly non-English sentences via non-English function-word ratio."""
    words = [w.lower() for w in _ALPHA_WORD_RE.findall(snippet)]
    if len(words) < 4:
        return False
    hits = sum(1 for w in words if w in NON_ENGLISH_FUNCTION_WORDS)
    return hits >= 3 and (hits / len(words)) >= 0.15


def _is_english_language_tag(language: str) -> bool:
    base = language.strip().lower().split("-")[0].split("_")[0]
    return base == "en"


def _is_semantic_eligible_span(span: CandidateSpan, doc: Any) -> bool:
    """Restrict semantic extraction to noun-chunk/skill-like phrases, rejecting verb clauses."""
    # When spaCy dependency/POS tags are available (e.g., en_core_web_sm), prefer noun_chunks
    # and reject spans containing pronouns, finite/auxiliary verbs, or sentence adverbs.
    has_pos = hasattr(doc, "has_annotation") and doc.has_annotation("POS")
    has_dep = hasattr(doc, "has_annotation") and doc.has_annotation("DEP")
    if has_pos:
        overlapping_tokens = [
            t
            for t in doc
            if not t.is_space
            and t.idx < span.end_char
            and (t.idx + len(t.text)) > span.start_char
        ]
        if not overlapping_tokens:
            return False
        if any(t.pos_ in {"PRON", "AUX", "ADV", "SCONJ"} for t in overlapping_tokens):
            return False
        # Reject finite/main verbs (VERB unless acting as a modifier inside a noun_chunk)
        if span.source_kind != "noun_chunk" and any(t.pos_ == "VERB" for t in overlapping_tokens):
            return False
        if has_dep and span.source_kind == "list_item" and len(span.text.split()) > 1:
            # For multi-word list items under en_core_web_sm, require no finite root verb
            if any(t.pos_ == "VERB" and t.dep_ == "ROOT" for t in overlapping_tokens):
                return False
    return True


def _extract_head_noun(span: CandidateSpan, doc: Any) -> str | None:
    """Return the syntactic head noun (spaCy DEP root) or trailing content word."""
    if hasattr(doc, "has_annotation") and doc.has_annotation("DEP"):
        overlapping = [
            t
            for t in doc
            if not t.is_space
            and t.idx < span.end_char
            and (t.idx + len(t.text)) > span.start_char
        ]
        # Find token whose head is outside the span (or root token)
        span_ids = {t.i for t in overlapping}
        for tok in overlapping:
            if tok.head.i not in span_ids or tok.head.i == tok.i:
                return tok.text.lower()
        if overlapping:
            return overlapping[-1].text.lower()
    words = [w.strip("&/-.,") for w in span.text.lower().split() if w.strip("&/-.,")]
    return words[-1] if words else None


def _is_prefiltered_semantic_candidate(span: CandidateSpan) -> bool:
    """Fast lexical pre-filter before batching phrase embeddings."""
    norm_term = normalize_surface(span.text)
    if len(norm_term) < 4:
        return False
    if (
        norm_term in NON_SKILL_STOPWORDS
        or norm_term in COMMON_ENGLISH_NON_SKILL_WORDS
        or norm_term in KNOWN_UNMAPPED_SKILL_TERMS
    ):
        return False
    words = [w.strip("&/-.,") for w in norm_term.split() if w.strip("&/-.,")]
    if not words:
        return False
    if len(words) == 1 and not _is_technical_single_token(span.text, norm_term):
        return False
    if any(w in SEMANTIC_CLAUSE_BLOCK_WORDS for w in words):
        return False
    blocked = NON_SKILL_STOPWORDS | COMMON_ENGLISH_NON_SKILL_WORDS | GENERIC_MODIFIER_WORDS
    if all(w in blocked for w in words):
        return False
    return True


def _extract_from_text(
    text: str,
    taxonomy: SkillTaxonomy,
    *,
    allow_fuzzy: bool = True,
    allow_semantic: bool = True,
    semantic_threshold: float = SEMANTIC_EXTRACTION_THRESHOLD,
) -> tuple[list[_SpanMatch], list[str]]:
    doc, candidates = generate_candidate_spans(text)

    # Sort longest spans first so multi-word skills ("machine learning", "power bi",
    # "data visualization") take precedence over sub-tokens.
    ngram_candidates = sorted(
        (c for c in candidates if c.source_kind == "ngram"),
        key=lambda c: (-(c.end_char - c.start_char), c.start_char),
    )
    phrase_candidates = sorted(
        (c for c in candidates if c.source_kind in {"list_item", "noun_chunk"}),
        key=lambda c: (-(c.end_char - c.start_char), c.start_char),
    )

    occupied_ranges: list[tuple[int, int]] = []
    best_by_skill_id: dict[str, _SpanMatch] = {}
    unmapped_terms: list[str] = []
    seen_unmapped: set[str] = set()

    def _record_match(res: NormalizationResult, span: CandidateSpan) -> None:
        evidence = extract_evidence_snippet(text, span.start_char, span.end_char, doc=doc)
        match = _SpanMatch(norm=res, span=span, evidence=evidence)
        occupied_ranges.append((span.start_char, span.end_char))
        existing = best_by_skill_id.get(res.skill_id)
        if existing is None or _is_better_match(match, existing):
            best_by_skill_id[res.skill_id] = match

    # Pass 1: Exact and Alias matching across n-grams and list items
    for span in [*ngram_candidates, *phrase_candidates]:
        if _overlaps_any(span, occupied_ranges):
            continue
        res = normalize_skill_internal(
            span.text,
            allow_fuzzy=False,
            allow_semantic=False,
            taxonomy=taxonomy,
        )
        if res is not None:
            if _is_ambiguous_short_measure(text, span, res):
                continue
            _record_match(res, span)

    # Pass 2: Fuzzy matching on remaining non-overlapping n-grams and list items
    if allow_fuzzy:
        for span in [*ngram_candidates, *(c for c in phrase_candidates if c.source_kind == "list_item")]:
            if _overlaps_any(span, occupied_ranges):
                continue
            res = normalize_skill_internal(
                span.text,
                allow_fuzzy=True,
                allow_semantic=False,
                taxonomy=taxonomy,
            )
            if res is not None and res.internal_method == "fuzzy":
                snippet = extract_evidence_snippet(text, span.start_char, span.end_char, doc=doc)
                if _is_non_english_sentence(snippet):
                    continue
                _record_match(res, span)

    # Pass 3: Semantic matching on remaining phrase candidates (noun chunks & list items)
    if allow_semantic:
        eligible_semantic_spans: list[tuple[CandidateSpan, str | None]] = []
        phrases_to_warm: list[str] = []
        blocked_vocab = NON_SKILL_STOPWORDS | COMMON_ENGLISH_NON_SKILL_WORDS | GENERIC_MODIFIER_WORDS

        for span in phrase_candidates:
            if _overlaps_any(span, occupied_ranges):
                continue
            if not _is_semantic_eligible_span(span, doc):
                continue
            if not _is_prefiltered_semantic_candidate(span):
                continue
            head_noun = _extract_head_noun(span, doc)
            eligible_semantic_spans.append((span, head_noun))
            norm_term = normalize_surface(span.text)
            phrases_to_warm.append(norm_term)
            words = [w.strip("&/-.,") for w in norm_term.split() if w.strip("&/-.,")]
            if any(w in GENERIC_MODIFIER_WORDS for w in words):
                specific_words = [w for w in words if w not in blocked_vocab]
                if specific_words:
                    phrases_to_warm.append(" ".join(specific_words))

        # Batch-encode all uncached eligible phrases in one pass (avoids 1-by-1 model calls)
        if phrases_to_warm:
            from . import embeddings as emb_mod

            if getattr(emb_mod.encode_single_cached, "__module__", "") == emb_mod.__name__:
                emb_mod.warm_phrase_cache(phrases_to_warm)

        for span, head_noun in eligible_semantic_spans:
            if _overlaps_any(span, occupied_ranges):
                continue
            res = normalize_skill_internal(
                span.text,
                allow_fuzzy=False,
                allow_semantic=True,
                semantic_threshold=semantic_threshold,
                head_noun=head_noun,
                taxonomy=taxonomy,
            )
            if res is not None and res.internal_method == "semantic":
                _record_match(res, span)

    # Pass 4: Collect recognizable unmapped technical terms without inventing IDs.
    # Combines (a) KNOWN_UNMAPPED_SKILL_TERMS reference set and (b) data-driven
    # structural technical-token detection (CamelCase, tech punctuation, acronyms).
    for span in [*ngram_candidates, *phrase_candidates]:
        if _overlaps_any(span, occupied_ranges):
            continue
        norm_text = normalize_surface(span.text)
        if norm_text in seen_unmapped:
            continue
        is_known_unmapped = norm_text in KNOWN_UNMAPPED_SKILL_TERMS
        is_data_driven = (
            span.source_kind == "ngram"
            and _is_data_driven_technical_term(span.text, norm_text, taxonomy)
        )
        if is_known_unmapped or is_data_driven:
            seen_unmapped.add(norm_text)
            unmapped_terms.append(span.text)
            occupied_ranges.append((span.start_char, span.end_char))

    ordered_matches = sorted(best_by_skill_id.values(), key=lambda m: m.span.start_char)
    return ordered_matches, unmapped_terms


def extract_skills(
    payload: dict[str, Any],
    *,
    allow_fuzzy: bool = True,
    allow_semantic: bool = True,
    semantic_threshold: float = SEMANTIC_EXTRACTION_THRESHOLD,
) -> dict[str, Any]:
    """Extract and normalize skills from an ``nlp_input.schema.json`` payload.

    Validates both input and output against the shared JSON schemas.
    """
    if not isinstance(payload, dict):
        raise InputValidationError(
            f"Input payload must be a dict matching nlp_input.schema.json, got {type(payload).__name__}."
        )
    text_val = payload.get("text")
    if isinstance(text_val, str) and not text_val.strip():
        raise InputValidationError("Input 'text' must not be empty or whitespace-only.")
    doc_id_val = payload.get("document_id")
    if isinstance(doc_id_val, str) and not doc_id_val.strip():
        raise InputValidationError("Input 'document_id' must not be empty or whitespace-only.")

    validate_payload(payload, "nlp_input", is_input=True)

    taxonomy = load_taxonomy()
    # Skip fuzzy matching when input language is not English (e.g., "und", "fr", "de")
    effective_allow_fuzzy = allow_fuzzy and _is_english_language_tag(payload["language"])
    matches, unmapped_terms = _extract_from_text(
        payload["text"],
        taxonomy,
        allow_fuzzy=effective_allow_fuzzy,
        allow_semantic=allow_semantic,
        semantic_threshold=semantic_threshold,
    )

    output: dict[str, Any] = {
        "document_id": payload["document_id"],
        "extracted_skills": [
            {
                "skill_id": m.norm.skill_id,
                "canonical_name": m.norm.canonical_name,
                "matched_text": m.norm.matched_text,
                "match_type": m.norm.schema_match_type,
                "confidence": round(float(m.norm.confidence), 4),
                "evidence": m.evidence,
                "start_char": m.span.start_char,
                "end_char": m.span.end_char,
            }
            for m in matches
        ],
        "unmapped_terms": unmapped_terms,
        "pipeline_version": PIPELINE_VERSION,
    }

    validate_payload(output, "nlp_output", is_input=False)
    return output


def extract_resume_skills(
    resume_text: str,
    *,
    document_id: str = "resume_1",
    language: str = "en",
    allow_fuzzy: bool = True,
    allow_semantic: bool = True,
) -> dict[str, Any]:
    """Public API: extract normalized skills from raw resume text.

    Returns a dictionary validated against ``nlp_output.schema.json``.
    """
    payload = {
        "document_id": document_id,
        "document_type": "resume",
        "language": language,
        "text": resume_text,
    }
    return extract_skills(
        payload,
        allow_fuzzy=allow_fuzzy,
        allow_semantic=allow_semantic,
    )


def extract_job_skills(
    job_description: str,
    *,
    document_id: str = "job_1",
    language: str = "en",
    allow_fuzzy: bool = True,
    allow_semantic: bool = True,
) -> dict[str, Any]:
    """Public API: extract normalized required skills from a job description.

    Returns a dictionary validated against ``nlp_output.schema.json``.
    """
    payload = {
        "document_id": document_id,
        "document_type": "job_description",
        "language": language,
        "text": job_description,
    }
    return extract_skills(
        payload,
        allow_fuzzy=allow_fuzzy,
        allow_semantic=allow_semantic,
    )


def extract_job_required_skill_ids(
    job_description: str,
    *,
    document_id: str = "job_1",
    language: str = "en",
    allow_fuzzy: bool = True,
    allow_semantic: bool = True,
) -> list[str]:
    """Extract canonical ``skill_id`` values from a job description."""
    result = extract_job_skills(
        job_description,
        document_id=document_id,
        language=language,
        allow_fuzzy=allow_fuzzy,
        allow_semantic=allow_semantic,
    )
    return [item["skill_id"] for item in result["extracted_skills"]]

"""Four-stage skill normalization pipeline: exact -> alias -> fuzzy -> semantic."""

from __future__ import annotations

import re
from dataclasses import dataclass
from functools import lru_cache
from typing import Any, Literal, Sequence

from rapidfuzz import fuzz
from rapidfuzz.distance import DamerauLevenshtein

from ..config import (
    BLOCKED_CONFUSION_PAIRS,
    COMMON_ENGLISH_NON_SKILL_WORDS,
    FUZZY_COMMON_ENGLISH_WORDS,
    FUZZY_MAX_LENGTH_DIFF,
    FUZZY_MIN_LENGTH,
    FUZZY_MIN_LENGTH_RATIO,
    FUZZY_THRESHOLD_DEFAULT,
    FUZZY_THRESHOLD_SHORT,
    FUZZY_TOKEN_MIN_LENGTH,
    FUZZY_TRANSPOSITION_MIN_LENGTH,
    FUZZY_TRANSPOSITION_THRESHOLD,
    GENERIC_MODIFIER_WORDS,
    KNOWN_UNMAPPED_SKILL_TERMS,
    NON_SKILL_STOPWORDS,
    SEMANTIC_CLAUSE_BLOCK_WORDS,
    SEMANTIC_CORE_MIN_SIMILARITY,
    SEMANTIC_EXTRACTION_THRESHOLD,
    SEMANTIC_GENERIC_BOOST_MAX,
    SEMANTIC_MIN_LENGTH,
)
from ..exceptions import InputValidationError
from .taxonomy import SkillEntry, SkillTaxonomy, load_taxonomy, normalize_surface

InternalMatchMethod = Literal["exact", "alias", "fuzzy", "semantic"]
SchemaMatchType = Literal["exact", "alias", "semantic"]

# Mapping rule documented for nlp_output.schema.json compliance:
# nlp_output.schema.json permits only {"exact", "alias", "semantic"}.
# Fuzzy matches resolve surface spelling variants/typos to an existing canonical
# name or alias in skills_taxonomy.json, so they map to "alias" in schema output.
INTERNAL_TO_SCHEMA_MATCH_TYPE: dict[InternalMatchMethod, SchemaMatchType] = {
    "exact": "exact",
    "alias": "alias",
    "fuzzy": "alias",
    "semantic": "semantic",
}


@dataclass(frozen=True)
class NormalizationResult:
    """Detailed internal normalization output preserving internal_method."""

    skill_id: str
    canonical_name: str
    matched_text: str
    internal_method: InternalMatchMethod
    schema_match_type: SchemaMatchType
    confidence: float
    similarity_score: float | None = None

    def to_public_dict(self) -> dict[str, Any]:
        """Return a clean dictionary for normalize_skill callers."""
        return {
            "skill_id": self.skill_id,
            "canonical_name": self.canonical_name,
            "matched_text": self.matched_text,
            "match_type": self.schema_match_type,
            "internal_method": self.internal_method,
            "confidence": self.confidence,
        }


def _is_blocked_pair(term_norm: str, target_norm: str, entry: SkillEntry) -> bool:
    if (term_norm, target_norm) in BLOCKED_CONFUSION_PAIRS:
        return True
    if (term_norm, entry.skill_id) in BLOCKED_CONFUSION_PAIRS:
        return True
    if (term_norm, normalize_surface(entry.canonical_name)) in BLOCKED_CONFUSION_PAIRS:
        return True
    return False


def _passes_token_fuzzy_threshold(term_tok: str, target_tok: str, threshold: float) -> float | None:
    """Evaluate a single token pair under length-diff, ratio, and 1-edit typo rules."""
    len_a = len(term_tok)
    len_b = len(target_tok)
    min_len = min(len_a, len_b)
    max_len = max(len_a, len_b)
    if abs(len_a - len_b) > FUZZY_MAX_LENGTH_DIFF:
        return None
    if max_len == 0 or (min_len / max_len) < FUZZY_MIN_LENGTH_RATIO:
        return None

    ratio = float(fuzz.ratio(term_tok, target_tok))
    if ratio >= threshold:
        return ratio

    # Allow 1-edit typos (e.g., adjacent transpositions like "pytohn" -> "python"
    # at 83.33% or "machien" -> "machine" at 85.71%) when length >= 6 and len_diff <= 1.
    if (
        min_len >= FUZZY_TRANSPOSITION_MIN_LENGTH
        and abs(len_a - len_b) <= 1
        and ratio >= FUZZY_TRANSPOSITION_THRESHOLD
        and DamerauLevenshtein.distance(term_tok, target_tok) <= 1
    ):
        return ratio
    return None


def _passes_fuzzy_guards(term_norm: str, target_norm: str, entry: SkillEntry) -> bool:
    if len(term_norm) < FUZZY_MIN_LENGTH or len(target_norm) < FUZZY_MIN_LENGTH:
        return False
    if (
        term_norm in NON_SKILL_STOPWORDS
        or term_norm in KNOWN_UNMAPPED_SKILL_TERMS
        or term_norm in FUZZY_COMMON_ENGLISH_WORDS
    ):
        return False
    if _is_blocked_pair(term_norm, target_norm, entry):
        return False

    term_words = term_norm.split()
    target_words = target_norm.split()
    if len(term_words) != len(target_words):
        return False

    if len(term_words) == 1:
        if abs(len(term_norm) - len(target_norm)) > FUZZY_MAX_LENGTH_DIFF:
            return False
        if (min(len(term_norm), len(target_norm)) / max(len(term_norm), len(target_norm))) < FUZZY_MIN_LENGTH_RATIO:
            return False

    return True


def _score_fuzzy_pair(term_norm: str, target_norm: str, threshold: float) -> float | None:
    """Score a candidate/target pair with strict per-token multi-word and length guards.

    - Single-word: ``abs(len_diff) <= 2``, ``len_ratio >= 0.80``, and ``fuzz.ratio >= 88.0``
      (or ``>= 83.0`` when ``DamerauLevenshtein.distance <= 1``, ``len_diff <= 1``, ``min_len >= 6``).
    - Multi-word: same token count, at least one token matches exactly, and every differing
      token pair passes the same token-level guards plus ``min(len) >= FUZZY_TOKEN_MIN_LENGTH``.
    """
    term_words = term_norm.split()
    target_words = target_norm.split()
    if len(term_words) != len(target_words):
        return None

    if len(term_words) == 1:
        return _passes_token_fuzzy_threshold(term_norm, target_norm, threshold)

    exact_token_count = 0
    token_scores: list[float] = []
    for tw, gw in zip(term_words, target_words):
        if tw == gw:
            exact_token_count += 1
            token_scores.append(100.0)
            continue
        if tw in NON_SKILL_STOPWORDS or tw in FUZZY_COMMON_ENGLISH_WORDS:
            return None
        if min(len(tw), len(gw)) < FUZZY_TOKEN_MIN_LENGTH:
            return None
        t_score = _passes_token_fuzzy_threshold(tw, gw, FUZZY_THRESHOLD_DEFAULT)
        if t_score is None:
            return None
        token_scores.append(t_score)

    if exact_token_count == 0:
        return None

    return float(fuzz.ratio(term_norm, target_norm))


@lru_cache(maxsize=16384)
def _fuzzy_lookup_cached(
    norm_term: str,
    tax_key: tuple[str, tuple[str, ...]],
) -> tuple[str, float] | None:
    """Cached fuzzy lookup returning (skill_id, best_score) for a normalized surface."""
    del tax_key
    taxonomy = load_taxonomy()
    term_len = len(norm_term)
    if term_len < FUZZY_MIN_LENGTH:
        return None
    if (
        norm_term in NON_SKILL_STOPWORDS
        or norm_term in KNOWN_UNMAPPED_SKILL_TERMS
        or norm_term in FUZZY_COMMON_ENGLISH_WORDS
    ):
        return None

    term_words_len = len(norm_term.split())
    threshold = FUZZY_THRESHOLD_DEFAULT
    best_score = 0.0
    best_skill_id: str | None = None

    for target_norm, target_len, target_words_len, entry in taxonomy.fuzzy_targets:
        if target_len < FUZZY_MIN_LENGTH or term_words_len != target_words_len:
            continue
        if term_words_len == 1:
            if abs(term_len - target_len) > FUZZY_MAX_LENGTH_DIFF:
                continue
            min_len = term_len if term_len < target_len else target_len
            max_len = target_len if term_len < target_len else term_len
            if (min_len / max_len) < FUZZY_MIN_LENGTH_RATIO:
                continue
        if _is_blocked_pair(norm_term, target_norm, entry):
            continue

        score = _score_fuzzy_pair(norm_term, target_norm, threshold)
        if score is not None and score > best_score:
            best_score = score
            best_skill_id = entry.skill_id

    if best_skill_id is None:
        return None
    return best_skill_id, best_score


def _match_fuzzy(
    raw_text: str,
    norm_term: str,
    taxonomy: SkillTaxonomy,
) -> NormalizationResult | None:
    if len(norm_term) < FUZZY_MIN_LENGTH:
        return None
    if (
        norm_term in NON_SKILL_STOPWORDS
        or norm_term in KNOWN_UNMAPPED_SKILL_TERMS
        or norm_term in FUZZY_COMMON_ENGLISH_WORDS
    ):
        return None

    # Use fast cached path for the default shared taxonomy; fall back to direct scan for custom instances
    if taxonomy.schema_version == load_taxonomy().schema_version and taxonomy.skill_ids == load_taxonomy().skill_ids:
        hit = _fuzzy_lookup_cached(norm_term, (taxonomy.schema_version, taxonomy.skill_ids))
        if hit is None:
            return None
        skill_id, best_score = hit
        best_entry = taxonomy.get(skill_id)
        if best_entry is None:
            return None
    else:
        threshold = FUZZY_THRESHOLD_SHORT if len(norm_term) == FUZZY_MIN_LENGTH else FUZZY_THRESHOLD_DEFAULT
        best_score = 0.0
        best_entry = None
        for entry in taxonomy.entries:
            for surface in entry.all_surface_forms():
                target_norm = normalize_surface(surface)
                if not _passes_fuzzy_guards(norm_term, target_norm, entry):
                    continue
                score = _score_fuzzy_pair(norm_term, target_norm, threshold)
                if score is not None and score > best_score:
                    best_score = score
                    best_entry = entry
        if best_entry is None:
            return None

    confidence = round(min(0.92, max(0.75, best_score / 100.0)), 4)
    return NormalizationResult(
        skill_id=best_entry.skill_id,
        canonical_name=best_entry.canonical_name,
        matched_text=raw_text,
        internal_method="fuzzy",
        schema_match_type=INTERNAL_TO_SCHEMA_MATCH_TYPE["fuzzy"],
        confidence=confidence,
        similarity_score=round(best_score / 100.0, 4),
    )


_TECH_SINGLE_TOKEN_RE = re.compile(
    r"^(?:[A-Za-z]*[a-z][A-Z][A-Za-z0-9]*|[A-Z]{3,8}|[A-Za-z0-9]+(?:[+#./-][A-Za-z0-9]+)+)$"
)


def _is_technical_single_token(raw_text: str, norm_term: str) -> bool:
    """Allow single-token semantic matching ONLY for technical-looking tokens."""
    if norm_term in NON_SKILL_STOPWORDS or norm_term in COMMON_ENGLISH_NON_SKILL_WORDS:
        return False
    return bool(_TECH_SINGLE_TOKEN_RE.match(raw_text.strip()))


def _has_concept_stem_match(
    specific_words: Sequence[str],
    all_words: Sequence[str],
    entry: SkillEntry,
) -> bool:
    """Check if any non-generic word (or concatenated form) matches a derived skill concept token."""
    concept_tokens = entry.concept_tokens(GENERIC_MODIFIER_WORDS | NON_SKILL_STOPWORDS)
    joined_all = "".join(all_words)
    for concept in concept_tokens:
        if joined_all == concept:
            return True
        for word in specific_words:
            if word == concept:
                return True
            if len(word) >= 6 and len(concept) >= 6 and word[:6] == concept[:6]:
                return True
    return False


def _passes_semantic_concept_guard(
    norm_term: str,
    entry: SkillEntry,
    full_sim: float,
    taxonomy: SkillTaxonomy,
    head_noun: str | None = None,
) -> bool:
    """Reject semantic matches driven solely by generic modifiers (e.g. 'project goals')."""
    raw_words = [w.strip("&/-.,") for w in norm_term.split()]
    words = [w for w in raw_words if w]
    if not words:
        return False

    blocked_vocab = NON_SKILL_STOPWORDS | COMMON_ENGLISH_NON_SKILL_WORDS | GENERIC_MODIFIER_WORDS
    specific_words = [w for w in words if w not in blocked_vocab]

    # Must contain at least one non-generic content word
    if not specific_words:
        return False

    # Direct concept/stem match (e.g., "visualization tools", "interactive visualizations",
    # "statistical methods", "Java Script", "Project & Delivery Management")
    if _has_concept_stem_match(specific_words, words, entry):
        return True

    # If the phrase contains a generic modifier (e.g., "project", "data", "team", "system"),
    # verify the non-generic head/core independently supports the target skill rather than
    # relying on generic-modifier inflation.
    has_generic_modifier = any(w in GENERIC_MODIFIER_WORDS for w in words)
    if has_generic_modifier:
        effective_head = head_noun.lower() if head_noun else words[-1]
        if effective_head in blocked_vocab:
            return False

        from ..extractor.embeddings import semantic_search_taxonomy

        core_phrase = " ".join(specific_words)
        core_hit = semantic_search_taxonomy(core_phrase, taxonomy=taxonomy)
        if core_hit is None:
            return False
        core_skill_id, core_sim = core_hit
        if core_skill_id != entry.skill_id:
            # Allow if core still meaningfully aligns with the target skill on its own
            from ..extractor.embeddings import get_taxonomy_embeddings, encode_single_cached
            import numpy as np

            tax_matrix = get_taxonomy_embeddings(taxonomy)
            idx_map = {e.skill_id: i for i, e in enumerate(taxonomy.entries)}
            target_idx = idx_map.get(entry.skill_id)
            if target_idx is None or tax_matrix.size == 0:
                return False
            core_vec = np.asarray(encode_single_cached(core_phrase), dtype=np.float32)
            if core_vec.shape[0] != tax_matrix.shape[1]:
                return False
            core_sim = float(np.clip(float(np.dot(tax_matrix[target_idx], core_vec)), 0.0, 1.0))

        # Core alone must stay reasonably close to the skill and not depend on a large generic boost
        if core_sim < max(0.32, SEMANTIC_CORE_MIN_SIMILARITY - 0.08):
            return False
        if (full_sim - core_sim) > (SEMANTIC_GENERIC_BOOST_MAX + 0.07):
            return False

    return True


def _match_semantic(
    raw_text: str,
    norm_term: str,
    taxonomy: SkillTaxonomy,
    threshold: float = SEMANTIC_EXTRACTION_THRESHOLD,
    head_noun: str | None = None,
) -> NormalizationResult | None:
    if len(norm_term) < SEMANTIC_MIN_LENGTH:
        return None
    if (
        norm_term in NON_SKILL_STOPWORDS
        or norm_term in COMMON_ENGLISH_NON_SKILL_WORDS
        or norm_term in KNOWN_UNMAPPED_SKILL_TERMS
    ):
        return None

    # Ignore pure numbers/punctuation
    if not any(ch.isalpha() for ch in norm_term):
        return None

    words = [w.strip("&/-.,") for w in norm_term.split() if w.strip("&/-.,")]
    if not words:
        return None
    # Guard 1: Single tokens must look explicitly technical (CamelCase, acronym, or tech punct);
    # plain single English words/inflections (e.g., "excels", "reacts", "teamwork") are rejected.
    if len(words) == 1 and not _is_technical_single_token(raw_text, norm_term):
        return None

    # Guard 2: Multi-word candidates must not be clause fragments (pronouns/verbs) or
    # consist solely of stopwords and common everyday English words.
    if any(w in SEMANTIC_CLAUSE_BLOCK_WORDS for w in words):
        return None
    blocked_vocab = NON_SKILL_STOPWORDS | COMMON_ENGLISH_NON_SKILL_WORDS | GENERIC_MODIFIER_WORDS
    if all(w in blocked_vocab for w in words):
        return None

    from ..extractor.embeddings import semantic_search_taxonomy

    result = semantic_search_taxonomy(norm_term, taxonomy=taxonomy)
    if result is None:
        return None

    skill_id, sim_score = result
    entry = taxonomy.get(skill_id)
    if entry is None:
        return None

    if _is_blocked_pair(norm_term, normalize_surface(entry.canonical_name), entry):
        return None

    if sim_score < threshold:
        return None

    if not _passes_semantic_concept_guard(
        norm_term,
        entry,
        sim_score,
        taxonomy,
        head_noun=head_noun,
    ):
        return None

    confidence = round(min(0.88, max(0.50, sim_score)), 4)
    return NormalizationResult(
        skill_id=entry.skill_id,
        canonical_name=entry.canonical_name,
        matched_text=raw_text,
        internal_method="semantic",
        schema_match_type=INTERNAL_TO_SCHEMA_MATCH_TYPE["semantic"],
        confidence=confidence,
        similarity_score=round(sim_score, 4),
    )


def normalize_skill_internal(
    raw_skill: str,
    *,
    allow_fuzzy: bool = True,
    allow_semantic: bool = True,
    semantic_threshold: float = SEMANTIC_EXTRACTION_THRESHOLD,
    head_noun: str | None = None,
    taxonomy: SkillTaxonomy | None = None,
) -> NormalizationResult | None:
    """Normalize a single raw skill string via exact -> alias -> fuzzy -> semantic."""
    if not isinstance(raw_skill, str):
        raise InputValidationError(
            f"raw_skill must be a non-empty string, got {type(raw_skill).__name__}."
        )
    cleaned = raw_skill.strip()
    if not cleaned:
        raise InputValidationError("raw_skill must not be empty or whitespace-only.")

    tax = taxonomy or load_taxonomy()
    norm_term = normalize_surface(cleaned)

    # Stage 1: Exact canonical match (also accept exact canonical skill_id)
    if norm_term in tax.exact_map:
        entry = tax.exact_map[norm_term]
        return NormalizationResult(
            skill_id=entry.skill_id,
            canonical_name=entry.canonical_name,
            matched_text=cleaned,
            internal_method="exact",
            schema_match_type="exact",
            confidence=1.0,
        )
    if norm_term in tax.by_id:
        entry = tax.by_id[norm_term]
        return NormalizationResult(
            skill_id=entry.skill_id,
            canonical_name=entry.canonical_name,
            matched_text=cleaned,
            internal_method="exact",
            schema_match_type="exact",
            confidence=1.0,
        )

    # Stage 2: Alias match
    if norm_term in tax.alias_map:
        entry = tax.alias_map[norm_term]
        return NormalizationResult(
            skill_id=entry.skill_id,
            canonical_name=entry.canonical_name,
            matched_text=cleaned,
            internal_method="alias",
            schema_match_type="alias",
            confidence=0.95,
        )

    # Stage 3: Fuzzy match (RapidFuzz)
    if allow_fuzzy:
        fuzzy_hit = _match_fuzzy(cleaned, norm_term, tax)
        if fuzzy_hit is not None:
            return fuzzy_hit

    # Stage 4: Semantic match (SentenceTransformer embeddings)
    if allow_semantic:
        semantic_hit = _match_semantic(
            cleaned,
            norm_term,
            tax,
            threshold=semantic_threshold,
            head_noun=head_noun,
        )
        if semantic_hit is not None:
            return semantic_hit

    return None


def normalize_skill(
    raw_skill: str,
    *,
    allow_fuzzy: bool = True,
    allow_semantic: bool = True,
) -> dict[str, Any] | None:
    """Public API: normalize a single skill string against skills_taxonomy.json.

    Returns a dictionary containing ``skill_id``, ``canonical_name``,
    ``matched_text``, ``match_type`` (schema-compatible), ``internal_method``,
    and ``confidence``, or ``None`` if the skill is not in the taxonomy.
    """
    result = normalize_skill_internal(
        raw_skill,
        allow_fuzzy=allow_fuzzy,
        allow_semantic=allow_semantic,
    )
    return result.to_public_dict() if result is not None else None


def normalize_skills(
    raw_skills: Sequence[str],
    *,
    allow_fuzzy: bool = True,
    allow_semantic: bool = True,
) -> dict[str, Any]:
    """Public API: normalize a sequence of raw skill strings.

    Returns ``{"normalized_skills": [...], "canonical_skill_ids": [...], "unmapped_terms": [...]}``.
    """
    if isinstance(raw_skills, (str, bytes)) or not isinstance(raw_skills, Sequence):
        raise InputValidationError(
            f"raw_skills must be a sequence of strings, got {type(raw_skills).__name__}."
        )

    normalized: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    canonical_ids: list[str] = []
    unmapped_terms: list[str] = []
    seen_unmapped: set[str] = set()

    for idx, item in enumerate(raw_skills):
        if not isinstance(item, str) or not item.strip():
            raise InputValidationError(
                f"raw_skills[{idx}] must be a non-empty string, got {item!r}."
            )
        res = normalize_skill_internal(
            item,
            allow_fuzzy=allow_fuzzy,
            allow_semantic=allow_semantic,
        )
        if res is None:
            key = normalize_surface(item)
            if key not in seen_unmapped:
                seen_unmapped.add(key)
                unmapped_terms.append(item.strip())
        else:
            normalized.append(res.to_public_dict())
            if res.skill_id not in seen_ids:
                seen_ids.add(res.skill_id)
                canonical_ids.append(res.skill_id)

    return {
        "normalized_skills": normalized,
        "canonical_skill_ids": canonical_ids,
        "unmapped_terms": unmapped_terms,
    }

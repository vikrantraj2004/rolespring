"""Candidate-to-job skill matching engine following skill_match_input/output schemas."""

from __future__ import annotations

from typing import Any, Sequence

from ..config import SEMANTIC_RELATION_THRESHOLD
from ..exceptions import InputValidationError, SchemaValidationError
from ..extractor.embeddings import taxonomy_pairwise_similarity
from ..normalization.taxonomy import load_taxonomy
from ..schemas import SKILL_ID_PATTERN, validate_payload


def _validate_canonical_skill_ids(skill_ids: Sequence[str], field_name: str) -> None:
    taxonomy = load_taxonomy()
    invalid_format = [sid for sid in skill_ids if not SKILL_ID_PATTERN.match(sid)]
    if invalid_format:
        raise InputValidationError(
            f"Invalid skill_id format in '{field_name}' (must match ^[a-z][a-z0-9_]*$): {invalid_format}"
        )
    unknown = [sid for sid in skill_ids if not taxonomy.contains_id(sid)]
    if unknown:
        raise InputValidationError(
            f"Unknown canonical skill_id(s) in '{field_name}' (not in skills_taxonomy.json): {unknown}"
        )


def _enforce_output_skill_id_regex(output: dict[str, Any]) -> None:
    """Enforce ^[a-z][a-z0-9_]*$ on skill_match_output (schema omits this pattern)."""
    for field in ("matched_skills", "missing_skills"):
        for sid in output[field]:
            if not SKILL_ID_PATTERN.match(sid):
                raise SchemaValidationError(
                    f"Output '{field}' contains invalid skill_id format: {sid!r}"
                )
    for rel in output["related_skills"]:
        for key in ("candidate_skill_id", "required_skill_id"):
            if not SKILL_ID_PATTERN.match(rel[key]):
                raise SchemaValidationError(
                    f"Output 'related_skills.{key}' contains invalid skill_id format: {rel[key]!r}"
                )


def match_skills_from_payload(
    payload: dict[str, Any],
    *,
    semantic_relation_threshold: float = SEMANTIC_RELATION_THRESHOLD,
) -> dict[str, Any]:
    """Match candidate skills against required job skills from a schema payload.

    Validates input against ``skill_match_input.schema.json`` and output against
    ``skill_match_output.schema.json``.
    """
    if not isinstance(payload, dict):
        raise InputValidationError(
            f"Input payload must be a dict matching skill_match_input.schema.json, "
            f"got {type(payload).__name__}."
        )

    validate_payload(payload, "skill_match_input", is_input=True)

    candidate_skills: list[str] = list(payload["candidate_skills"])
    required_skills: list[str] = list(payload["required_skills"])
    include_semantic_relations: bool = bool(payload.get("include_semantic_relations", True))

    _validate_canonical_skill_ids(candidate_skills, "candidate_skills")
    _validate_canonical_skill_ids(required_skills, "required_skills")

    candidate_set = set(candidate_skills)
    matched_skills = [sid for sid in required_skills if sid in candidate_set]
    missing_skills = [sid for sid in required_skills if sid not in candidate_set]

    # Required-skill coverage formula:
    #   match_percentage = (len(matched_skills) / len(required_skills)) * 100
    # Related semantic skills are reported separately and NEVER inflate match_percentage.
    if required_skills:
        match_percentage = round((len(matched_skills) / len(required_skills)) * 100.0, 2)
    else:
        match_percentage = 0.0

    related_skills: list[dict[str, Any]] = []
    if include_semantic_relations and missing_skills and candidate_skills:
        taxonomy = load_taxonomy()
        for req_id in missing_skills:
            for cand_id in candidate_skills:
                similarity = taxonomy_pairwise_similarity(cand_id, req_id, taxonomy=taxonomy)
                if similarity >= semantic_relation_threshold:
                    related_skills.append(
                        {
                            "candidate_skill_id": cand_id,
                            "required_skill_id": req_id,
                            "similarity_score": round(similarity, 4),
                        }
                    )
        related_skills.sort(
            key=lambda item: (-item["similarity_score"], item["required_skill_id"], item["candidate_skill_id"])
        )

    matching_method = (
        "exact_canonical_with_semantic_relations"
        if include_semantic_relations
        else "exact_canonical_only"
    )

    output: dict[str, Any] = {
        "matched_skills": matched_skills,
        "related_skills": related_skills,
        "missing_skills": missing_skills,
        "match_percentage": match_percentage,
        "matching_method": matching_method,
    }

    validate_payload(output, "skill_match_output", is_input=False)
    _enforce_output_skill_id_regex(output)
    return output


def match_skills(
    candidate_skills: Sequence[str],
    required_skills: Sequence[str],
    *,
    include_semantic_relations: bool = True,
    semantic_relation_threshold: float = SEMANTIC_RELATION_THRESHOLD,
) -> dict[str, Any]:
    """Public API: compare candidate canonical skill IDs against job-required skill IDs.

    Parameters:
        candidate_skills: Sequence of unique canonical ``skill_id`` strings.
        required_skills: Sequence of unique canonical ``skill_id`` strings.
        include_semantic_relations: Whether to include related semantic pairs for missing skills.
        semantic_relation_threshold: Minimum cosine similarity for ``related_skills``.

    Returns:
        Dictionary validated against ``skill_match_output.schema.json``.
    """
    if isinstance(candidate_skills, (str, bytes)) or not isinstance(candidate_skills, Sequence):
        raise InputValidationError(
            f"candidate_skills must be a sequence of strings, got {type(candidate_skills).__name__}."
        )
    if isinstance(required_skills, (str, bytes)) or not isinstance(required_skills, Sequence):
        raise InputValidationError(
            f"required_skills must be a sequence of strings, got {type(required_skills).__name__}."
        )

    payload = {
        "candidate_skills": list(candidate_skills),
        "required_skills": list(required_skills),
        "include_semantic_relations": include_semantic_relations,
    }
    return match_skills_from_payload(
        payload,
        semantic_relation_threshold=semantic_relation_threshold,
    )

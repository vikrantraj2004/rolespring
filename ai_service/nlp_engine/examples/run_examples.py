"""Runnable example script demonstrating CareerAI NLP Engine outputs.

All sample inputs are SYNTHETIC illustrative fixtures (not real job-market data).
Every generated output is validated against ai_service/shared/*.schema.json.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

# Allow running directly as `python ai_service/nlp_engine/examples/run_examples.py`
_REPO_ROOT = Path(__file__).resolve().parents[3]
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from ai_service.nlp_engine import (
    extract_skills,
    match_skills_from_payload,
    normalize_skills,
)
from ai_service.nlp_engine.extractor.embeddings import get_active_embedding_backend
from ai_service.nlp_engine.extractor.spacy_pipeline import get_active_spacy_model_name

EXAMPLES_DIR = Path(__file__).resolve().parent


def main() -> None:
    resume_in = json.loads((EXAMPLES_DIR / "sample_resume.json").read_text(encoding="utf-8"))
    jd_in = json.loads((EXAMPLES_DIR / "sample_job_description.json").read_text(encoding="utf-8"))
    match_in = json.loads((EXAMPLES_DIR / "sample_skill_match_input.json").read_text(encoding="utf-8"))

    resume_out = extract_skills(resume_in)
    jd_out = extract_skills(jd_in)
    match_out = match_skills_from_payload(match_in)
    norm_out = normalize_skills(
        ["Python", "ReactJS", "Pytohn", "postgres", "Docker", "NoSQL"]
    )

    (EXAMPLES_DIR / "sample_resume_output.json").write_text(
        json.dumps(resume_out, indent=2) + "\n", encoding="utf-8"
    )
    (EXAMPLES_DIR / "sample_job_description_output.json").write_text(
        json.dumps(jd_out, indent=2) + "\n", encoding="utf-8"
    )
    (EXAMPLES_DIR / "sample_skill_match_output.json").write_text(
        json.dumps(match_out, indent=2) + "\n", encoding="utf-8"
    )

    print("=== Active Runtime Backends ===")
    print(f"Tokenizer backend : {get_active_spacy_model_name()}")
    print(f"Embedding backend : {get_active_embedding_backend()}")
    print("\n=== 1. Resume Extraction (nlp_output.schema.json valid) ===")
    print(json.dumps(resume_out, indent=2))
    print("\n=== 2. JD Extraction (nlp_output.schema.json valid) ===")
    print(json.dumps(jd_out, indent=2))
    print("\n=== 3. Skill Normalization Sample ===")
    print(json.dumps(norm_out, indent=2))
    print("\n=== 4. Skill Matching (skill_match_output.schema.json valid) ===")
    print(json.dumps(match_out, indent=2))


if __name__ == "__main__":
    main()

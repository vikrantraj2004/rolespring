# CareerAI Custom NLP & Intelligent Skill-Matching Engine

Reusable Python NLP module (`ai_service/nlp_engine/`) for resume skill extraction, job-description skill extraction, canonical taxonomy normalization, and candidate-to-job skill matching.

All inputs and outputs adhere strictly to the read-only contracts in `ai_service/shared/`. This module exposes pure Python functions only (no FastAPI endpoints, database connections, or frontend/backend changes).

---

## 1. Directory Structure

```text
ai_service/nlp_engine/
  __init__.py                  # Public API exports
  config.py                    # Paths, thresholds, short-token & stopword guards
  exceptions.py                # Custom exception hierarchy
  schemas.py                   # Draft 2020-12 jsonschema validation helpers
  requirements.txt             # Pinned dependencies
  README.md                    # Documentation & MISSING_TAXONOMY_SKILLS log
  normalization/
    __init__.py
    taxonomy.py                # Read-only loader for shared/skills_taxonomy.json
    normalizer.py              # 4-stage pipeline: exact -> alias -> fuzzy -> semantic
  extractor/
    __init__.py
    embeddings.py              # Lazy-singleton SentenceTransformer + cached taxonomy embeddings
    spacy_pipeline.py          # Lazy-singleton spaCy tokenizer/chunker + evidence snippets
    skill_extractor.py         # Resume & job-description extraction functions
  matching/
    __init__.py
    skill_matcher.py           # Candidate-to-job skill matching & coverage scoring
  examples/
    sample_resume.json         # SYNTHETIC illustrative input
    sample_job_description.json# SYNTHETIC illustrative input
    sample_skill_match_input.json # SYNTHETIC illustrative input
    sample_resume_output.json  # Generated schema-valid output
    sample_job_description_output.json # Generated schema-valid output
    sample_skill_match_output.json # Generated schema-valid output
    run_examples.py            # Runnable end-to-end example script
  evaluation/
    __init__.py
    evaluate_on_jobs.py        # Dev/held-out evaluation (semantic True vs False)
    diagnose_semantic.py       # CLI diagnostic for semantic & low-confidence (<0.8) hits
    score_review.py            # Scores human-labelled evaluation/semantic_review.csv
    semantic_review.csv        # Labelled 21-row semantic review set (preserved; never overwritten)
    # semantic_review_latest.csv (generated at runtime by evaluate_on_jobs.py; excluded from clean zip)
    evaluation_report.md       # Real-dataset held-out/dev evaluation report
  tests/
    __init__.py                # Test package marker
    conftest.py                # SYNTHETIC pytest fixtures & backend header
    test_normalization.py
    test_extractor.py
    test_matching.py
    test_real_embeddings.py    # Real all-MiniLM-L6-v2 tests (no monkeypatching)
    test_validation_and_schemas.py
```

---

## 2. Setup & Installation

**Requirements:** Python 3.11+ (bounded ranges in `requirements.txt` support Python 3.11+ including Colab and Python 3.14; `torch` is intentionally not pinned so `sentence-transformers` resolves the environment-appropriate PyTorch build).

```bash
pip install -r ai_service/nlp_engine/requirements.txt
# Optional: download full English spaCy pipeline for noun-chunk parsing
python -m spacy download en_core_web_sm
```

> **Runtime Note:** `spacy_pipeline.py` tries `en_core_web_sm`, falls back to `spacy.blank("en")` if the model is not downloaded, and falls back to a regex tokenizer if OS policy blocks spaCy native DLLs. `embeddings.py` loads `sentence-transformers/all-MiniLM-L6-v2` once as a thread-safe lazy singleton and caches taxonomy embeddings; if PyTorch DLLs are blocked by OS Application Control (e.g., Windows `WinError 4551`), it falls back transparently to an L2-normalized scikit-learn TF-IDF cosine backend (`fallback:tfidf_word_char_cosine`).

---

## 3. Pipeline Architecture, Thresholds & Design Decisions

### Four-Stage Matching Order
1. **`exact`** (`confidence = 1.0`): Case-insensitive, whitespace-normalized match against `canonical_name` (or exact `skill_id`) in `skills_taxonomy.json` on token boundaries.
2. **`alias`** (`confidence = 0.95`): Boundary-aware match against `aliases` in `skills_taxonomy.json`.
3. **`fuzzy`** (`confidence = 0.75–0.92`, RapidFuzz): Runs only on English inputs (`language` base tag `"en"`, skipping `"und"` / `"fr"` / etc. and skipping sentences flagged by `NON_ENGLISH_FUNCTION_WORDS`) for unmapped candidates of length `>= 5` (against taxonomy surfaces of length `>= 5`) not in `NON_SKILL_STOPWORDS`, `KNOWN_UNMAPPED_SKILL_TERMS`, `FUZZY_COMMON_ENGLISH_WORDS`, or `BLOCKED_CONFUSION_PAIRS`.
   - **Length & Threshold Guards:** Single-word and differing multi-word tokens require `|len(a) - len(b)| <= 2`, `min(len)/max(len) >= 0.80`, and `fuzz.ratio >= 88.0` (or `>= 83.0` when `DamerauLevenshtein.distance <= 1`, `|len_diff| <= 1`, and `min(len) >= 6`). Multi-word fuzzy matches additionally require exact token-count equality (`token_sort_ratio` scrambling is disabled), at least one exact token match, and `min(len) >= 5` on every differing token.
   - **Justification:** Requiring `|len_diff| <= 2` and `len_ratio >= 0.80` rejects prefix/suffix-inflated unrelated words like `"Telecommunications"` vs `"communication"` (`len_diff = 5`, `ratio = 0.722`) and `"postes"` vs `"postgres"` (`len_ratio = 0.750`, `DL_dist = 2`). Requiring `88.0%` generally while allowing `>= 83.0%` for single-edit typos (`DL_dist <= 1`, `len >= 6`) keeps `"Pytohn"` (`83.33%`, `DL=1`), `"Machien Learning"` (`85.71%`, `DL=1`), `"Javscript"` (`94.74%`), `"Postgress"` (`94.12%`), `"Data Visualisation"` (`92.31%`), and `"data visualizations"` (`96.30%`) passing while rejecting multi-edit false positives (`"PostgreDB"` `DL=3`, `"Steep learning"`, `"on programming"`, `"prompt management"`, `"product management"`). Language-tag and French/European function-word sentence checks prevent cross-language false positives (such as French `"postes"`) without relying on ad-hoc foreign stopword lists.
   - **Schema Mapping Rule (`fuzzy` -> `alias`):** `nlp_output.schema.json` sets `"additionalProperties": false` and restricts `match_type` to `["exact", "alias", "semantic"]`. Internally `normalizer.py` preserves `internal_method = "fuzzy"`, and maps `"fuzzy"` to `"alias"` in `nlp_output` because fuzzy string matching resolves a surface spelling variant/typo to an existing taxonomy label rather than conceptual semantic similarity. `internal_method` is exposed in `normalize_skill()` (which is not constrained by `nlp_output.schema.json`) and omitted from `nlp_output` schema dicts.
4. **`semantic`** (`confidence = 0.50–0.88`, `all-MiniLM-L6-v2` cosine similarity): Runs on remaining phrase candidates of length `>= 4` against pre-computed, cached L2-normalized taxonomy embeddings (batch-encoded via `warm_phrase_cache(..., batch_size=64)` per extraction pass and cached in `_PHRASE_VECTOR_CACHE`), with strict plain-English and generic-modifier guards:
   - **Common-Word & Clause Guards:** Single-token semantic matching is restricted strictly to technical-looking tokens (`_is_technical_single_token`: CamelCase, uppercase acronyms, or technical punctuation), blocking `NON_SKILL_STOPWORDS` and `COMMON_ENGLISH_NON_SKILL_WORDS` (e.g., `"excels"`, `"reacts"`, `"leads"`, `"teamwork"`, `"notes"`, `"confidence"`). Multi-word phrases containing clause verbs/pronouns (`SEMANTIC_CLAUSE_BLOCK_WORDS`) or composed solely of stopwords/common words are rejected, and when spaCy POS/DEP tags are active (`en_core_web_sm`), `_is_semantic_eligible_span` rejects spans with `PRON`, `AUX`, `ADV`, `SCONJ`, or non-modifier `VERB` tokens.
   - **Generic-Modifier & Head-Noun Guard (`_passes_semantic_concept_guard`):** A real Colab run over 906 postings showed 73 semantic hits where >= 52 (71%) mapped to `project_management` driven solely by the generic word `"project"` (e.g., `"project goals"` at `0.7076`, `"multiple projects"`, `"project tasks"`, `"project stakeholders"`, `"project finance"`, `"department and project teams"`), overlapping in score with valid matches like `"visual reporting"` (`0.6202`). Because threshold tuning alone cannot separate them, `_passes_semantic_concept_guard` derives non-generic concept tokens from `skills_taxonomy.json` (`canonical_name` + `aliases` excluding `GENERIC_MODIFIER_WORDS | NON_SKILL_STOPWORDS`) and requires:
     1. At least one non-generic content word (`specific_words` non-empty, rejecting `"multiple projects"`, `"project goals"`, `"project tasks"`, etc.);
     2. Either a non-generic content word / concatenated form matches a derived skill concept stem (keeping `"visualization tools"`, `"interactive visualizations"`, `"statistical methods"`, `"Java Script"`, and `"Project & Delivery Management"` passing), **or**
     3. When a generic modifier is present without a concept-stem match, the phrase's syntactic head noun (`span.root` / trailing word) must not be generic/blocked, and the stripped non-generic core phrase must independently score `>= max(0.32, SEMANTIC_CORE_MIN_SIMILARITY - 0.08)` with generic-modifier boost `<= SEMANTIC_GENERIC_BOOST_MAX + 0.07` (keeping `"project estimation"` working while blocking `"project finance"`).
   - **Cleaned `matched_text` & Offsets (`clean_span_bounds`):** Boundary whitespace, newlines, and non-skill punctuation are stripped and internal whitespace/newlines collapsed (e.g., `'project managers\n\n Participate'` → `'project managers Participate'`, `'visualization tool.'` → `'visualization tool'`), keeping `start_char`/`end_char` aligned with the trimmed substring.
   - **Extraction Threshold (`0.62`):** Kept unchanged at `0.62` after Colab re-verification (`113 passed, 0 skipped, 0 failed` with real `all-MiniLM-L6-v2` and `spacy:en_core_web_sm`) and the 21-row AI-assisted review of `evaluation/semantic_review.csv` (`17` correct, `4` incorrect, `80.95%` precision; structural guards carry the precision load rather than threshold tuning).
   - **Relation Threshold (`0.48`):** Used in `match_skills()` to surface transferable/adjacent candidate skills for `missing_skills` without counting them as direct matches.

### Explainability & Concept Separation
Every extracted skill carries:
- `evidence`: Containing sentence or bounded context window containing `matched_text` verbatim.
- `confidence`: Extraction certainty (`[0.0, 1.0]`) reflecting how reliably the surface text resolved to the taxonomy entry.
- `similarity_score` (in `related_skills`): Cosine similarity (`[0.0, 1.0]`) between two distinct taxonomy skills.
- **Candidate proficiency is NOT inferred:** Extraction confidence and semantic similarity are never represented or interpreted as candidate skill proficiency.

---

## 4. Skill Matching Formula & Worked Example

Required-skill coverage is defined strictly as:

```text
match_percentage = (len(matched_skills) / len(required_skills)) * 100
```

(If `required_skills` is empty, `match_percentage` is `0.0`.)

**Worked Example:**
- `candidate_skills = ["python", "postgresql", "machine_learning", "typescript", "power_bi"]`
- `required_skills = ["python", "sql", "deep_learning", "data_visualization", "communication"]`
- Direct canonical intersection (`matched_skills`): `["python"]` (1 skill).
- Missing required skills (`missing_skills`): `["sql", "deep_learning", "data_visualization", "communication"]` (4 skills).
- `match_percentage = (1 / 5) * 100 = 20.0%`.
- `related_skills` (e.g., `machine_learning` <-> `deep_learning` at similarity `>= 0.48`) are listed **separately** in `related_skills`. They **do not** remove items from `missing_skills` and **do not** inflate `match_percentage` above `20.0%`.

---

## 5. Public API Reference

All public functions are exported from `ai_service.nlp_engine`.

### 5.1 `extract_resume_skills`
- **Signature:** `extract_resume_skills(resume_text: str, *, document_id: str = "resume_1", language: str = "en", allow_fuzzy: bool = True, allow_semantic: bool = True) -> dict[str, Any]`
- **Parameters:** `resume_text` (`str`, non-empty), `document_id` (`str`, non-empty), `language` (`str`, min length 2), `allow_fuzzy` (`bool`), `allow_semantic` (`bool`).
- **Returns:** Dictionary validated against `ai_service/shared/nlp_output.schema.json` (`document_id`, `extracted_skills`, `unmapped_terms`, `pipeline_version`).
- **Validation & Errors:** Raises `InputValidationError` (subclass of `ValueError`) for `None`, non-string, empty/whitespace text, or invalid `nlp_input` schema fields; raises `SchemaValidationError` if output validation fails.
- **Example:**
  ```python
  from ai_service.nlp_engine import extract_resume_skills
  result = extract_resume_skills("Skills: Python, ReactJS, Postgres, Docker", document_id="res_01")
  ```

### 5.2 `extract_job_skills`
- **Signature:** `extract_job_skills(job_description: str, *, document_id: str = "job_1", language: str = "en", allow_fuzzy: bool = True, allow_semantic: bool = True) -> dict[str, Any]`
- **Parameters & Validation:** Same contract as `extract_resume_skills`, setting `document_type="job_description"`.
- **Returns:** Dictionary validated against `ai_service/shared/nlp_output.schema.json`.
- **Example:**
  ```python
  from ai_service.nlp_engine import extract_job_skills
  result = extract_job_skills("Required: Python, SQL, Machine Learning", document_id="jd_01")
  ```

### 5.3 `extract_job_required_skill_ids`
- **Signature:** `extract_job_required_skill_ids(job_description: str, *, document_id: str = "job_1", language: str = "en", allow_fuzzy: bool = True, allow_semantic: bool = True) -> list[str]`
- **Returns:** Deduplicated list of canonical `skill_id` strings extracted from the job description.
- **Example:**
  ```python
  from ai_service.nlp_engine import extract_job_required_skill_ids
  req_ids = extract_job_required_skill_ids("Required: Python, SQL, Machine Learning")
  ```

### 5.4 `extract_skills`
- **Signature:** `extract_skills(payload: dict[str, Any], *, allow_fuzzy: bool = True, allow_semantic: bool = True, semantic_threshold: float = 0.62) -> dict[str, Any]`
- **Parameters:** `payload` matching `ai_service/shared/nlp_input.schema.json`.
- **Returns:** Dictionary validated against `ai_service/shared/nlp_output.schema.json`.
- **Validation & Errors:** Raises `InputValidationError` if `payload` fails `nlp_input.schema.json` or has blank text/`document_id`.

### 5.5 `normalize_skill` and `normalize_skills`
- **Signatures:**
  - `normalize_skill(raw_skill: str, *, allow_fuzzy: bool = True, allow_semantic: bool = True) -> dict[str, Any] | None`
  - `normalize_skills(raw_skills: Sequence[str], *, allow_fuzzy: bool = True, allow_semantic: bool = True) -> dict[str, Any]`
- **Returns:**
  - `normalize_skill` returns `{"skill_id", "canonical_name", "matched_text", "match_type", "internal_method", "confidence"}` or `None` if unmapped.
  - `normalize_skills` returns `{"normalized_skills": [...], "canonical_skill_ids": [...], "unmapped_terms": [...]}`.
- **Validation & Errors:** Raises `InputValidationError` on `None`, non-string/non-sequence, or empty/whitespace entries.
- **Example:**
  ```python
  from ai_service.nlp_engine import normalize_skill, normalize_skills
  single = normalize_skill("Pytohn")
  batch = normalize_skills(["Python", "ReactJS", "Docker"])
  ```

### 5.6 `match_skills` and `match_skills_from_payload`
- **Signatures:**
  - `match_skills(candidate_skills: Sequence[str], required_skills: Sequence[str], *, include_semantic_relations: bool = True, semantic_relation_threshold: float = 0.48) -> dict[str, Any]`
  - `match_skills_from_payload(payload: dict[str, Any], *, semantic_relation_threshold: float = 0.48) -> dict[str, Any]`
- **Parameters:** Sequences of unique canonical `skill_id` strings present in `skills_taxonomy.json`.
- **Returns:** Dictionary validated against `ai_service/shared/skill_match_output.schema.json` (`matched_skills`, `related_skills`, `missing_skills`, `match_percentage`, `matching_method`).
- **Validation & Errors:** Raises `InputValidationError` on non-sequence/non-dict input, schema violations (duplicate IDs, invalid pattern), or unknown `skill_id` values not in `skills_taxonomy.json`.
- **Example:**
  ```python
  from ai_service.nlp_engine import match_skills
  match_res = match_skills(["python", "postgresql"], ["python", "sql", "communication"])
  ```

---

## 6. Running Tests & Examples

Run from the repository root (`rolespring-main/`):

```bash
# Run pytest suite (uses SYNTHETIC fixtures; -p no:cacheprovider avoids root .pytest_cache)
pytest ai_service/nlp_engine/tests -v -rs -p no:cacheprovider

# Run example script (generates and validates sample outputs)
python ai_service/nlp_engine/examples/run_examples.py

# Run evaluation against an external jobs_clean.jsonl file (read-only; writes fresh semantic CSV to evaluation/semantic_review_latest.csv so evaluation/semantic_review.csv is preserved; override with --output-semantic-csv)
python ai_service/nlp_engine/evaluation/evaluate_on_jobs.py <path-to-jobs_clean.jsonl>

# Diagnose semantic or low-confidence (< 0.8) matches on jobs_clean.jsonl (recommended on Colab)
python ai_service/nlp_engine/evaluation/diagnose_semantic.py <path-to-jobs_clean.jsonl>

# Score semantic precision on the preserved 21-row labelled evaluation/semantic_review.csv (default path)
python ai_service/nlp_engine/evaluation/score_review.py ai_service/nlp_engine/evaluation/semantic_review.csv
```

> **Note on Checked-In Example Outputs:** The checked-in files in `ai_service/nlp_engine/examples/` (`sample_resume_output.json`, `sample_job_description_output.json`, and `sample_skill_match_output.json`) were generated on Google Colab (Linux, Python `3.13.18`) by running `examples/run_examples.py` with embedding backend `sentence-transformers/all-MiniLM-L6-v2` and tokenizer `spacy:en_core_web_sm` (producing `related_skills` containing `machine_learning` -> `deep_learning` with `similarity_score` `0.5546` for `sample_skill_match_input.json`). On a machine where `torch` cannot load, the same script falls back to `fallback:tfidf_word_char_cosine` and `related_skills` may be empty.

---

## 7. Verification Status

Latest verification runs observed across the author's Windows host (latest run with real MiniLM + earlier DLL-blocked fallback runs), the agent sandbox run (offline network), and Google Colab (Linux with real `all-MiniLM-L6-v2` and `spacy:en_core_web_sm`):

| Environment | Python | Embedding Backend | Tokenizer Backend | Tests Passed / Skipped / Failed | Duration / Notes |
| --- | --- | --- | --- | --- | --- |
| Author's Windows host (latest run) | `3.14.7` | `sentence-transformers/all-MiniLM-L6-v2` (real model loaded) | `spacy:blank_en` | `114 passed, 0 skipped, 0 failed` | `8.66 s` (`python -m pytest ai_service/nlp_engine/tests`); real-model blocking from earlier Windows runs was not observed here (cause of the difference not diagnosed) |
| Author's Windows host (earlier runs) | `3.14.7` | `fallback:tfidf_word_char_cosine` | `fallback:regex_tokenizer` / `spacy:blank_en` | `98 passed, 14 skipped, 0 failed` (`99 passed, 14 skipped, 0 failed` post-fix pre-CSV-test) | Real-model tests (`test_real_embeddings.py`) were skipped because Windows Application Control blocked a native DLL (`torch`/`_rust`) and TF-IDF fallback was used |
| Agent sandbox run (offline network, **not** author's machine) | `3.14.7` | `fallback:tfidf_word_char_cosine` | `spacy:blank_en` | `100 passed, 14 skipped, 0 failed` | `84.59 s`; HuggingFace Hub unreachable offline so TF-IDF fallback ran and 14 real-MiniLM tests skipped |
| Google Colab (Linux) | `3.13.18` | `sentence-transformers/all-MiniLM-L6-v2` | `spacy:en_core_web_sm` | `113 passed, 0 skipped, 0 failed` | `36.52 s`; full real-model suite on Colab |

### Verification & Dataset Evaluation Summary

- **Test suites:**
  - Author's Windows host, latest run (`Python 3.14.7`, `sentence-transformers/all-MiniLM-L6-v2` real model loaded, `spacy:blank_en`, `python -m pytest ai_service/nlp_engine/tests`): `114 passed, 0 skipped, 0 failed` (`8.66 s`).
  - Author's Windows host, earlier runs: real-model tests were skipped because Windows Application Control blocked a native DLL (`torch`/`_rust`) and the `fallback:tfidf_word_char_cosine` fallback was used. This blocking was not observed in the latest Windows run; the cause of the difference was not diagnosed.
  - Agent sandbox run (offline network, HuggingFace Hub unreachable, `fallback:tfidf_word_char_cosine`, `spacy:blank_en` — sandbox environment, not the author's machine): `100 passed, 14 skipped, 0 failed` (`84.59 s`).
  - Google Colab (Linux, `Python 3.13.18`, `sentence-transformers/all-MiniLM-L6-v2`, `spacy:en_core_web_sm`): `113 passed, 0 skipped, 0 failed` (`36.52 s`).
- **Evaluation on `jobs_clean.jsonl` (Google Colab current re-run, real `all-MiniLM-L6-v2`, `spacy:en_core_web_sm`, deterministic split `dev=456` / `held-out=450`, total run time `523.67 s`, semantic review CSV exported `21` rows):**
  - **Held-out (`allow_semantic=True`, semantic ON):** coverage `383/450` (`85.11%`), Jaccard `0.975`, `only_nlp_engine 27`, counts `exact 872`, `alias 159` (`fuzzy 2`), `semantic 13`.
  - **Held-out (`allow_semantic=False`, semantic OFF):** coverage `382/450` (`84.89%`), Jaccard `0.9833`, `only_nlp_engine 14`.
  - **Cross-run note:** Identical to the earlier `533.25 s` Colab evaluation, confirming that the `spacy_pipeline.py` double-space fix did not change results on this dataset under `en_core_web_sm`.
- **Semantic-path precision on the human-reviewed sample (`21` rows, Colab real `all-MiniLM-L6-v2`):** `correct=17`, `incorrect=4`, `precision=80.95%` (`17/21`).
  - **Labelling & sample caveats:** AI-assisted. The labels were suggested by an AI assistant (Claude) from the short evidence snippets and adopted by the project author; two rows (`2` and `6`) were borderline (`2 -> correct`, `6 -> incorrect`). This is not an independent human annotation. No gold set exists. The sample is small (`21` rows), so this is not a statistically strong estimate. The incorrect/borderline rows are mostly `project_management` matches (rows `5`, `7`, `17`, plus borderline `2`).
  - **`score_review.py` output (from the 21-row labelled Colab CSV):**
    ```text
    Total rows   : 21
    Reviewed     : 21 (correct=17, incorrect=4)
    Unlabelled   : 0
    Precision    : 80.95% (17/21)
    Per skill_id :
      - data_visualization: 100.0% (6/6, unlabelled=0)
      - javascript: 100.0% (1/1, unlabelled=0)
      - project_management: 57.14% (4/7, unlabelled=0)
      - sql: 50.0% (1/2, unlabelled=0)
      - statistics: 100.0% (5/5, unlabelled=0)
    ```

### Verification Limitations

1. **Agreement Is Not Accuracy:** Jaccard and overlap counts measure agreement between two dictionary/rule-based methods (`nlp_engine` and the dataset's `required_skills`), **not** human ground-truth accuracy, and do not prove correctness.
2. **Tuning Leakage Caveat:** Guards and thresholds were designed after reviewing false positives from all `906` records, so the `dev=456` / `held-out=450` split reduces but does not remove tuning leakage.
3. **Python 3.11 Not Tested:** Verified on Python `3.14.7` (Windows host) and Python `3.13.18` (Google Colab Linux); Python `3.11` has **not** been tested.
4. **Dataset Bias & Weak Labels:** `jobs_clean.jsonl` is weak-labelled, exclusively sourced from LinkedIn postings, and heavily weighted toward India-based jobs.
5. **Small Starter Taxonomy:** `ai_service/shared/skills_taxonomy.json` has only `16` skills.
6. **Heuristic Unmapped-Term Detector:** `unmapped_terms` discovery combines `KNOWN_UNMAPPED_SKILL_TERMS` with heuristic punctuation/CamelCase/acronym rules (`_is_data_driven_technical_term`), so it misses ordinary multi-word terms outside those heuristics.
7. **Earlier Windows Fallback & Tokenizer Differences:** In earlier Windows host runs, Windows Application Control (`WinError 4551`) blocked native DLLs (`torch`/`_rust` and/or spaCy `trainable_pipe`), activating `fallback:tfidf_word_char_cosine` and `fallback:regex_tokenizer` (where syntactic `noun_chunks` are unavailable and trailing content words approximate head nouns). This DLL block was not observed in the latest Windows host run (`sentence-transformers/all-MiniLM-L6-v2` and `spacy:blank_en` loaded cleanly); the cause of the difference was not diagnosed. Note also that `spacy:blank_en` itself omits `DEP` noun chunks (unlike `spacy:en_core_web_sm`).
8. **Scope of Mocked Tests:** Mocked tests (`*_with_mocked_embeddings`, `*_with_mocked_model`) test pipeline routing, thresholds, caching, and guards only; `tests/test_real_embeddings.py` exercises real `all-MiniLM-L6-v2` embeddings.

---

## 8. MISSING_TAXONOMY_SKILLS

The starter `ai_service/shared/skills_taxonomy.json` defines 16 canonical skills. Per project rules, this module **never invents canonical IDs**. The following commonly occurring skills (observed in the CareerAI UI `JobExplorer.tsx` / `LoginForm.tsx` and synthetic resumes/JDs) are currently missing from `skills_taxonomy.json` and should be reviewed by the integration lead for taxonomy expansion:

- **Cloud & DevOps:** `aws`, `azure`, `gcp`, `docker`, `kubernetes`, `terraform`, `ci/cd`, `git`, `linux`
- **Backend & APIs:** `fastapi`, `flask`, `spring boot`, `rest api`, `graphql`, `express`, `next.js`
- **Databases & Caching:** `mongodb`, `redis`, `mysql`, `nosql`
- **Data Science & AI/ML Libraries:** `pandas`, `numpy`, `scikit-learn`, `pytorch`, `tensorflow`, `keras`, `nlp`, `spacy`, `transformers`, `llm`, `spark`, `airflow`, `tableau`
- **Programming Languages:** `java`, `c++`, `c#`, `go`, `rust`
- **Frontend & Design:** `html`, `css`, `tailwindcss`, `figma`, `angular`, `vue`, `svelte`
- **Data Engineering & QA:** `snowflake`, `databricks`, `looker`, `kafka`, `rabbitmq`, `pytest`, `jest`, `selenium`, `playwright`
- **Product & Workflow:** `agile`, `scrum`, `a/b testing`, `product strategy`, `problem solving`

---

## 9. Assumptions & Known Limitations

1. **Starter Taxonomy Size & No Relationship Graph:** `ai_service/shared/skills_taxonomy.json` currently contains only 16 skills and has **no** explicit skill-relationship field. Consequently, `related_skills` in `skill_match_output` is computed purely from cosine similarity between pre-computed, cached embeddings of taxonomy `canonical_name` + `aliases` (no hardcoded or invented skill relationships).
2. **Short-Alias Boundary & Case Rules:** Very short aliases (`"js"`, `"ts"`, `"ml"`, `"dl"`, `"node"`) use strict token-boundary matching (preventing false hits like `"ml"` in `"html"` or `"ts"` in `"assets"`) plus a numeric-prefix guard for lowercase 2-letter aliases (preventing `"500 ml"` from matching `machine_learning`).
3. **Unmapped Term Discovery (Hardcoded Limitation + Data-Driven Extension):** Originally, `unmapped_terms` relied solely on the hardcoded `KNOWN_UNMAPPED_SKILL_TERMS` list in `config.py`, which meant newly emerging tools not on that list were missed. Pass 4 now pairs `KNOWN_UNMAPPED_SKILL_TERMS` with a clearly labelled data-driven technical-token detector (`_is_data_driven_technical_term` in `extractor/skill_extractor.py`) that surfaces single tokens with technical punctuation (`C++`, `C#`, `.NET`, `CI/CD`, `Vue.js`), CamelCase/PascalCase identifiers (`LangChain`, `GraphQL`, `BigQuery`, `PyTorch`), and 2–6 character uppercase technical acronyms (`ETL`, `SDK`, `LLM`, `REST`) outside `NON_TECH_ACRONYMS`, without ever inventing canonical taxonomy IDs. Ordinary multi-word English phrases not matching these signals are still not emitted in `unmapped_terms`.
4. **OS Policy Fallback:** When `torch` or `spacy` native binaries are blocked by host Application Control (`WinError 4551`), the TF-IDF cosine fallback captures lexical and character n-gram similarity rather than true transformer semantic similarity; semantic paraphrases without word overlap require `all-MiniLM-L6-v2` to score above `0.62`.
5. **No Proficiency Estimation:** Extraction outputs reflect mention detection and normalization confidence only, never candidate years of experience or mastery level.

# CareerAI - Member 1: Data Pipeline, Dataset and EDA

Dataset version: **`careerai_jobs_v1`** - reproducible preprocessing of the team's scraped LinkedIn job postings into a
schema-compliant JSONL dataset for the NLP (Member 2) and career-classification (Member 3) modules.
Everything lives in `ai_service/data_pipeline/`; nothing outside it was changed (`ai_service/shared/` is read-only).

## 1. Source, licence and collection
- **Input:** `raw/scraped_jobs.json` (unmodified copy of the file supplied by the team; sha256 in `data_quality_report.json`).
  2500 records, LinkedIn postings scraped on 2026-04-30, 2026-05-01; 89% of raw locations are Indian cities (keyword check).
- **Licence / usage terms: NOT supplied with the file and not verifiable from it.** Descriptions are employers' text and the data was
  scraped from LinkedIn. **Confirm scraping/redistribution permission before publishing the dataset outside the project.**
- Nothing was fabricated: no job text, skills, salaries or sources were generated. Missing values stay missing (null/omitted).

## 2. Quick start (Python 3.11)
```bash
cd ai_service/data_pipeline
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python -m pipeline.run            # preprocessing + EDA -> outputs/
python -m pytest -q tests         # tests (unit, end-to-end, validation of real outputs, determinism)
```
CLI options: `--raw PATH --out DIR --config PATH --shared DIR --no-eda`. Output is byte-for-byte deterministic for the same input+config.

## 3. What the pipeline does (and deliberately does not do)
| Step | Rule |
|---|---|
| Load | Raw JSON array of objects (error otherwise). Raw file is never modified. |
| Clean text | Decode HTML entities (e.g. `&amp;`), normalise NBSP/zero-width/newlines, trim. **Wording, casing, line structure kept** (useful for NLP). No stemming, lowercasing, stop-word removal or boilerplate stripping. |
| Invalid records | Missing id/title/description, description < 50 chars, invalid `scraped_at` -> excluded with reason. |
| Duplicates | Same `id` (first kept) or same company + full description (first kept). Reposts of identical text would leak between train/test splits. |
| Category | Derived from the **title** with auditable keyword rules (`config/pipeline_config.json`). Out-of-scope titles (`no_category_match`) and titles matching several categories (`ambiguous_category_conflict`) are **excluded, not forced**. Source `role_family_hint` is **not** used as a label (it is a noisy search bucket). |
| Skills | Mentions of canonical taxonomy terms in title+description -> canonical `skill_id`s only. Ambiguous short aliases (`ts`, `dl`, `node`) skipped; stricter patterns for `excel`, `react`, `ml`, `js`. |
| Experience | Source `seniority_level` mapped to the contract enum (see data dictionary); unmapped -> `unknown`. |
| Language | `en` only if clearly English (stopword ratio), else `und`. |
| Validation | Every record validated against `job_record.schema.json` + taxonomy/category membership before writing. |
| Preserved info | Fields the closed schema cannot hold go to `outputs/jobs_clean_metadata.jsonl`; excluded records are kept in full in `excluded_records.jsonl`. |

## 4. Results (careerai_jobs_v1)
- Collected **2500** -> processed **906** -> excluded **1594** (ambiguous_category_conflict: 6, description_too_short: 1, duplicate_content: 175, duplicate_id: 29, no_category_match: 1383).
- Schema validation: 906 checked, 0 failed.
- Category distribution: software_engineer 644, finance_associate 103, product_manager 76, ai_ml_engineer 55, data_analyst 23, consultant 5; **`ux_ui_designer` has 0 records**; classes under 30 records: ['consultant', 'data_analyst']; majority:minority ratio 128.8.
- Experience: {'entry_level': 115, 'junior': 181, 'lead': 58, 'mid_level': 216, 'unknown': 336}. Language: {'en': 896, 'und': 10}.
- 85.54% of records mention >=1 taxonomy skill (mean 2.328).
- Details and figures: `outputs/data_quality_report.json`, `outputs/eda_report.md`, `outputs/figures/`.

## 5. Output files
| File | Content |
|---|---|
| `outputs/jobs_clean.jsonl` | Clean, schema-valid records (one JSON object per line). |
| `outputs/jobs_clean_metadata.jsonl` | Sidecar, same order/`job_id`: original seniority, industry, function, hints, label rule hits, skill mention counts, text sizes. |
| `outputs/excluded_records.jsonl` | Every excluded record, full original + reason. |
| `outputs/data_quality_report.json` | Counts, missingness, duplicates, distributions, validation, taxonomy-gap evidence, notes for the integration lead. |
| `outputs/eda_report.md`, `outputs/figures/*.png` | EDA with explanation of each figure (numbers computed from the data). |
| `docs/DATA_DICTIONARY.md` | Every field of every output file. |
| `samples/` | 12 real raw records (`sample_input.json`) and the pipeline's output for them (`sample_output*.jsonl`, `sample_excluded.jsonl`). |

## 6. Stable Python interfaces (import from `ai_service/data_pipeline`)
```python
from pipeline.run import run_pipeline, normalize_record
from pipeline.contracts import load_contracts
from pipeline.skills import SkillMatcher
from pipeline.labeling import CategoryLabeler
from pipeline.cleaning import clean_text, clean_title, detect_language
```
- `run_pipeline(raw_path, out_dir, config_path, shared_dir=ai_service/shared) -> dict` - runs all stages, writes the 4 data files, returns the quality report.
  Raises `ValueError` if the raw file is not a JSON array of objects. Example: `run_pipeline("raw/scraped_jobs.json", "outputs", "config/pipeline_config.json")`.
- `load_contracts(shared_dir=...) -> Contracts` - `.taxonomy` (skill_id->entry), `.category_ids`, `.validate_job_record(record) -> list[str]` (empty = valid; also checks skill/category membership), `.consistency_problems() -> list[str]`.
- `SkillMatcher(taxonomy, policy).extract(text) -> dict[skill_id, count]` - canonical IDs only, sorted by id. Example: `SkillMatcher(c.taxonomy, cfg["skill_matching"]).extract("Python and SQL")` -> `{"python": 1, "sql": 1}`.
- `CategoryLabeler(rules, overrides=None, suppressions=None).label(title) -> LabelResult(status, category, candidates, rule_hits, suppressed)`; `status` in `labelled|no_match|conflict`.
- `normalize_record(raw, cfg, labeler, matcher, contracts) -> (job, meta)`; raises `RecordError(reason, detail)` for records that cannot be cleaned.
- `clean_text(value) -> str`, `clean_title(value) -> str`, `detect_language(text, min_tokens, min_ratio, undetermined) -> "en"|"und"`.

**Consuming the dataset (Member 2/3):**
```python
import pandas as pd
df = pd.read_json("outputs/jobs_clean.jsonl", lines=True)
X, y = (df.title + ". " + df.description), df.career_category_id    # text, label
```
Use stratified splits and per-class metrics. Join `jobs_clean_metadata.jsonl` on `job_id` for extra fields.

## 7. Handover notes for the integration lead (contract gaps - nothing in `shared/` was modified)
1. **Taxonomy too narrow:** 16 skills; frequently mentioned terms it lacks (records mentioning, of 906): agile 248, java 217, git 207, ci/cd 199, aws 192, leadership 148, azure 141, docker 132. `required_skills` is sparse and soft-skill-heavy (`communication`). Suggested additions are evidence only (`taxonomy_gap_probe_counts`); no IDs were created.
2. **Categories too narrow:** 1383 records fit none of the 7 categories (HR, sales, marketing, legal, operations, DevOps, data engineering, program management...). They are preserved in `excluded_records.jsonl` and can be labelled once categories are added.
3. **`ux_ui_designer` has no records** in this scrape; `consultant` (5) and `data_analyst` (23) are too small to train/evaluate reliably. More collection is needed for those classes.
4. Category enums are hardcoded in `job_record.schema.json` and `prediction_output.schema.json`; adding a category needs coordinated edits (not done here).
5. `job_record.schema.json` is closed (`additionalProperties:false`), hence the metadata sidecar. `job_id` is the source id (`linkedin_<n>`).
6. `required_skills` for jobs comes from mention matching, not labelled requirements; Member 2's NLP engine should be treated as the better source once available.
7. The final dataset still has to be moved to the root `data/` folder by the integration lead (this folder deliberately does not touch it).

## 8. Known limitations
- Categories are **weak labels** from title keywords, never human-verified; expect noise (e.g. finance-sector roles containing "Finance", AI-flavoured management titles). Rules and suppressions are in the config and can be reviewed/overridden.
- Selection bias: one platform, two scrape days, India-heavy (90% of clean records), roles the scraper searched for. **Not representative of the job market.**
- 1383 of 2500 records (55%) are out of the 7-category scope; only 906 are trainable.
- `experience_level` never yields `senior` (source 'Mid-Senior level' cannot be split without guessing); 336 records are `unknown`.
- Some descriptions contain career-page boilerplate or non-English text (e.g. French page chrome); kept as-is, tagged `und` where not clearly English. 8 clean records have descriptions under 300 characters (minimum kept: 100).
- Language detection is a heuristic, not a full language identifier.
- Duplicate rule treats same company + identical text as duplicates even when posted for several locations.
- Skill matching is dictionary-based over a 16-skill taxonomy; precision guards exist but there is no annotated skill gold set, so no precision/recall is claimed.
- Environment note: developed/tested on Python 3.12 in the sandbox; code uses no post-3.11 features. Python 3.11 itself was not available to run.

## 9. Files in this folder
```
./README.md
./config/pipeline_config.json
./docs/DATA_DICTIONARY.md
./outputs/data_quality_report.json
./outputs/eda_report.md
./outputs/excluded_records.jsonl
./outputs/figures/fig01_pipeline_funnel.png
./outputs/figures/fig02_category_distribution.png
./outputs/figures/fig03_top_skills.png
./outputs/figures/fig04_skill_by_category_heatmap.png
./outputs/figures/fig05_experience_levels.png
./outputs/figures/fig06_description_length_by_category.png
./outputs/figures/fig07_hint_vs_category.png
./outputs/figures/fig08_taxonomy_gap_terms.png
./outputs/jobs_clean.jsonl
./outputs/jobs_clean_metadata.jsonl
./pipeline/__init__.py
./pipeline/cleaning.py
./pipeline/contracts.py
./pipeline/eda.py
./pipeline/labeling.py
./pipeline/run.py
./pipeline/skills.py
./raw/scraped_jobs.json
./requirements.txt
./samples/sample_excluded.jsonl
./samples/sample_input.json
./samples/sample_output.jsonl
./samples/sample_output_metadata.jsonl
./tests/conftest.py
./tests/test_outputs.py
./tests/test_pipeline.py
./tests/test_units.py
```

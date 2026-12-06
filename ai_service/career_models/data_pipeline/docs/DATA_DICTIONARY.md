# Data dictionary - careerai_jobs_v1

## `outputs/jobs_clean.jsonl` (one JSON object per line; validates against `ai_service/shared/job_record.schema.json`)

| Field | Type | Required | Description / derivation |
|---|---|---|---|
| `job_id` | string | yes | Source id kept verbatim (e.g. `linkedin_4404078812`); unique in the file. |
| `source` | string | yes | Constant `linkedin` (platform the posting was scraped from). |
| `original_job_id` | string | no | Source id without the `linkedin_` prefix (the LinkedIn job number). |
| `title` | string | yes | Source `title` with HTML entities decoded and whitespace collapsed. Casing/wording unchanged. |
| `description` | string | yes | Source `description` with HTML entities decoded, NBSP/zero-width characters normalised, `\r\n`->`\n`, trailing spaces trimmed, 3+ newlines reduced to one blank line. Wording and line structure otherwise unchanged. At least 50 characters. |
| `career_category_id` | enum | yes | One of the 7 IDs in `career_categories.json`. **Derived from the title** with keyword rules (`config/pipeline_config.json`); weak label, not human-verified. |
| `required_skills` | string[] | yes | Sorted, unique canonical `skill_id`s from `skills_taxonomy.json` whose terms are *mentioned* in title+description. May be empty (taxonomy has only 16 skills). Not a parsed requirements section. |
| `experience_level` | enum | yes | Mapped from source `seniority_level`: Entry level, Internship -> `entry_level`; Associate -> `junior`; Mid-Senior level -> `mid_level`; Director, Executive -> `lead`; Not Applicable (or unmapped) -> `unknown`. `senior` is never produced. |
| `language` | string | yes | `en` only if the description is clearly English by a stopword-ratio heuristic, else `und` (undetermined). |
| `collected_at` | date | yes | Source `scraped_at` (`YYYY-MM-DD`). |
| `source_url` | string/null | no | Source `url` (LinkedIn posting URL). |
| `company` | string/null | no | Source `company`, whitespace-collapsed. |
| `location` | string/null | no | Source `location`; null when missing in the source (1 record in raw). |
| `employment_type` | string/null | no | Source `employment_type` verbatim (Full-time, Contract, Internship, ...). |

Salary fields (`salary_min/max/currency`) are omitted: the source has no salary data. Nothing is imputed.

## `outputs/jobs_clean_metadata.jsonl` (sidecar, same order and `job_id` as `jobs_clean.jsonl`)

The shared schema is closed (`additionalProperties: false`), so useful source information that does not fit lives here.

| Field | Description |
|---|---|
| `job_id`, `dataset_version` | Join key and `careerai_jobs_v1`. |
| `source_seniority_level` | Original LinkedIn seniority label (before mapping). |
| `experience_level_was_mapped` | False if the source label was missing/unrecognised (then `unknown`). |
| `source_job_function`, `source_industry` | Original LinkedIn fields (verbatim; may be null). |
| `source_role_family_hint` | Search bucket the posting was scraped under. **Noisy; not a label.** |
| `source_remote_hint` | Boolean hint from the scraper. |
| `label_method`, `label_rule_hits` | `title_keyword_rules_v1` and, per candidate category, the regex rules that matched (audit trail). |
| `skill_mentions` | `{skill_id: mention_count}` behind `required_skills`. |
| `description_chars`, `description_words` | Cleaned description size. |

## `outputs/excluded_records.jsonl`

`{job_id, reason, detail, kept_job_id?, source_record}` - the full original record plus why it is not in the clean set. Reasons: `duplicate_id`, `duplicate_content`, `missing_required_field`, `description_too_short`, `invalid_collected_at`, `no_category_match`, `ambiguous_category_conflict`, `schema_validation_failed` (0 in v1).

## Source fields not carried to `jobs_clean.jsonl`
`posted_at`, `domain_hint`, `experience_years_hint` are empty in 100% of raw records (nothing to preserve). All other raw fields are either in the clean record or the metadata sidecar; the untouched raw file is `raw/scraped_jobs.json`.

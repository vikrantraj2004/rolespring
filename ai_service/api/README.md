# RoleSpring Python AI Service (`ai_service/api`)

Unified FastAPI inference service exposing RoleSpring's **NLP Engine**, **Career Models**, and **curated job catalogue** over HTTP JSON endpoints, strictly validated against the authoritative contracts in `ai_service/shared/`.

---

## 1. Architecture & Startup Lifecycle

At application startup (FastAPI `lifespan`), the service initializes and caches all shared state once in memory (`app.state.ai`):

1. **Import Path Configuration (`config.py:ensure_python_paths`):** Adds both the repository root and `ai_service/` to `sys.path` so `ai_service.nlp_engine` resolves from root while pre-trained `.joblib` artifacts in `ai_service/career_models/artifacts/` can unpickle `career_models.preprocessing.text.clean_text`.
2. **Authoritative Contracts (`contracts.py`):** Compiles Draft 2020-12 JSON Schema validators from `ai_service/shared/` (`nlp_input`, `nlp_output`, `skill_match_input`, `skill_match_output`, `prediction_input`, `prediction_output`, `job_record`) and loads `skills_taxonomy.json` (16 canonical skills) and `career_categories.json` (7 categories).
3. **NLP Engine (`services.py`):** Loads `SkillTaxonomy`, initializes the spaCy pipeline (`en_core_web_sm` → `spacy:blank_en` → regex fallback), and warms `sentence-transformers/all-MiniLM-L6-v2` (or `fallback:tfidf_word_char_cosine` if PyTorch native DLLs are unavailable) and taxonomy embeddings.
4. **Career Predictor (`services.py`):** Instantiates `CareerPredictor` once and pre-loads the default **`svm`** (`tfidf_linear_svm`) model artifact.
5. **Curated Job Catalogue (`catalog.py`):** Loads and validates `ai_service/data_pipeline/outputs/jobs_clean.jsonl` (906 schema-valid records) into memory. Missing catalogue or model files degrade cleanly (reported in `/health` and returning HTTP `503` on dependent endpoints).

---

## 2. Environment & Setup (Target: Python 3.12)

Use a clean Python 3.12 virtual environment with `ai_service/api/requirements.txt`:

```bash
python -m venv .venv-ai
# Windows:
.venv-ai\Scripts\activate
# Linux/macOS:
source .venv-ai/bin/activate

pip install -r ai_service/api/requirements.txt
# Optional: full English spaCy pipeline for noun-chunk semantic extraction
python -m spacy download en_core_web_sm
```

### Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `ROLESPRING_DEFAULT_CAREER_MODEL` | `svm` | Default classifier (`svm`, `traditional`, `naive_bayes`, `bilstm`) |
| `ROLESPRING_JOBS_PATH` | `ai_service/data_pipeline/outputs/jobs_clean.jsonl` | Override curated job catalogue JSONL path |
| `ROLESPRING_ARTIFACTS_DIR` | `ai_service/career_models/artifacts` | Override trained model artifacts directory |
| `ROLESPRING_WARM_EMBEDDINGS` | `true` | Set to `false` to defer embedding model loading until first NLP request |
| `HF_HUB_OFFLINE` | unset | Set to `1` when running offline with a cached `all-MiniLM-L6-v2` model to avoid Hub retry delays |

### Running Locally

From the repository root:

```bash
uvicorn ai_service.api.main:app --host 127.0.0.1 --port 8000
```

Interactive OpenAPI docs are available at `http://127.0.0.1:8000/docs`.

---

## 3. API Endpoints

### `GET /health`
Returns readiness and diagnostics for NLP, Career Models, and the Job Catalogue (`"status": "ok"` or `"degraded"`).

### `POST /nlp/extract-skills`
Extracts and normalizes skills from resume or job-description text.
- **Request schema:** `ai_service/shared/nlp_input.schema.json`
- **Response schema:** `ai_service/shared/nlp_output.schema.json`

**Example request:**
```json
{
  "document_id": "resume_001",
  "document_type": "resume",
  "language": "en",
  "text": "Built Python and ReactJS services backed by PostgreSQL and Docker."
}
```

**Example response:**
```json
{
  "document_id": "resume_001",
  "extracted_skills": [
    {
      "skill_id": "python",
      "canonical_name": "Python",
      "matched_text": "Python",
      "match_type": "exact",
      "confidence": 1.0,
      "evidence": "Built Python and ReactJS services backed by PostgreSQL and Docker.",
      "start_char": 6,
      "end_char": 12
    }
  ],
  "unmapped_terms": ["Docker"],
  "pipeline_version": "nlp_engine-1.0.0"
}
```

### `POST /nlp/normalize-skills`
Normalizes frontend display names, aliases, or extracted skill objects against `skills_taxonomy.json`, returning canonical IDs and unmapped terms separately without failing on unknown skills.

**Example request:**
```json
{
  "skills": ["React", "Node.js", "AWS", "Docker"],
  "allow_fuzzy": true,
  "allow_semantic": true
}
```

**Example response:**
```json
{
  "normalized_skills": [
    {
      "skill_id": "react",
      "canonical_name": "React",
      "matched_text": "React",
      "match_type": "exact",
      "internal_method": "exact",
      "confidence": 1.0
    },
    {
      "skill_id": "node_js",
      "canonical_name": "Node.js",
      "matched_text": "Node.js",
      "match_type": "exact",
      "internal_method": "exact",
      "confidence": 1.0
    }
  ],
  "canonical_skill_ids": ["react", "node_js"],
  "unmapped_terms": ["AWS", "Docker"]
}
```

### `POST /nlp/match-skills`
Matches candidate skills against required job skills.
- Accepts canonical `skill_id` arrays (`skill_match_input.schema.json`), frontend display names (`"React"`, `"AWS"`), or extracted skill objects (`{"skill_id": "python", ...}`).
- Unmapped UI skills are filtered gracefully (never crashing matching) and returned in `X-Unmapped-Candidate-Skills` / `X-Unmapped-Required-Skills` response headers—or directly in the JSON body when `?include_unmapped=true` is passed.
- When `include_unmapped=false` (default), the response strictly conforms to `ai_service/shared/skill_match_output.schema.json`.

**Example request:**
```json
{
  "candidate_skills": ["Python", "React", "AWS"],
  "required_skills": ["python", "sql", "Docker"],
  "include_semantic_relations": true
}
```

**Example response (`include_unmapped=false`):**
```json
{
  "matched_skills": ["python"],
  "related_skills": [],
  "missing_skills": ["sql"],
  "match_percentage": 50.0,
  "matching_method": "exact_canonical_with_semantic_relations"
}
```

### `POST /career/predict`
Predicts career categories from raw English text (`prediction_input.schema.json` → `prediction_output.schema.json`).
- Uses `svm` (`tfidf_linear_svm`) by default; optional `?model_type=traditional|naive_bayes|svm|bilstm` query parameter.
- Preserves `"score_type": "normalized_score"` semantics (scores are normalized model outputs, **not** calibrated probabilities).

**Example request:**
```json
{
  "text": "Build Python machine learning and deep learning production systems.",
  "language": "en",
  "top_k": 3
}
```

**Example response:**
```json
{
  "predictions": [
    {"career_category_id": "ai_ml_engineer", "score": 0.611175995593457},
    {"career_category_id": "software_engineer", "score": 0.21324960883182023},
    {"career_category_id": "finance_associate", "score": 0.09535535411748013}
  ],
  "model_name": "tfidf_linear_svm",
  "model_version": "1.0.0",
  "score_type": "normalized_score"
}
```

### `GET /jobs`
Lists curated jobs from `ai_service/data_pipeline/outputs/jobs_clean.jsonl` (each record valid under `job_record.schema.json`).
- **Query parameters:** `category`, `experience_level`, `skill` (canonical ID or display label), `location`, `q`, `limit` (`1..100`, default `20`), `offset` (`>= 0`, default `0`).

### `POST /jobs/match`
Ranks curated jobs against `resume_text`, `candidate_skills`, or both:
- Extracts skills from raw `resume_text` via `nlp_engine` and normalizes any `candidate_skills`.
- Runs `CareerPredictor` on raw `resume_text` independently (never from extracted skill IDs alone).
- Runs `match_skills` per job and returns `candidate_profile` (canonical IDs, unmapped skills separately, extracted skills, optional career prediction) plus sorted `matches` containing `job` (`job_record`), `skill_match` (`skill_match_output`), and `category_matches_prediction`.

---

## 4. Known Limitations & Model Caveats

- **UX/UI Designer Gap:** `jobs_clean.jsonl` contains **0** `ux_ui_designer` records (`missing_categories: ["ux_ui_designer"]`), and only `5` `consultant` records. The trained models cannot predict `ux_ui_designer`.
- **Starter Taxonomy Size:** `ai_service/shared/skills_taxonomy.json` defines 16 canonical skills. Skills outside this taxonomy (e.g., `AWS`, `Docker`, `TensorFlow`, `Kubernetes`) are reported in `unmapped_terms` / `unmapped_skills` and excluded from canonical `match_percentage`.
- **Uncalibrated Scores:** Career prediction scores (`score_type: "normalized_score"`) are ranking/confidence indicators, not calibrated probabilities.

# RoleSpring AI Service — Railway Deployment Guide (Phase 1)

This document covers deploying the Python FastAPI service (`ai_service/`) independently as a Docker container on **Railway**.

---

## 1. Build & Container Configuration

- **Repository Root Directory:** `/` (default repo root, so `ai_service` is packaged at `/app/ai_service` and `uvicorn ai_service.api.main:app` resolves imports cleanly)
- **Dockerfile Path:** `ai_service/Dockerfile`
- **Build Context Exclusions:** Root `.dockerignore` excludes `.venv-ai/`, `.venv-career/`, `node_modules/`, `src/`, `server/`, `.env*`, and raw training datasets while keeping:
  - `ai_service/api/`
  - `ai_service/shared/`
  - `ai_service/nlp_engine/`
  - `ai_service/career_models/artifacts/`
  - `ai_service/data_pipeline/outputs/jobs_clean.jsonl`

> **Important Git-Deploy Note (`jobs_clean.jsonl`):**  
> Root `.gitignore` currently ignores `**/outputs/` (which matches `ai_service/data_pipeline/outputs/jobs_clean.jsonl`).
> - Deploying with `railway up` from your local workspace includes `jobs_clean.jsonl` automatically (since `.dockerignore` does not exclude it).
> - If you connect Railway directly to a **GitHub repo**, `jobs_clean.jsonl` will be missing from Git unless you either force-track it (`git add -f ai_service/data_pipeline/outputs/jobs_clean.jsonl`) or mount a Railway Volume and set `ROLESPRING_JOBS_PATH`. If missing, `/health` reports `"status": "degraded"` (`job_catalog.ready: false`) and `/jobs*` returns `503`.

---

## 2. Startup Command & Health Check

- **Container Start Command (`CMD` in `ai_service/Dockerfile`):**
  ```sh
  exec uvicorn ai_service.api.main:app --host 0.0.0.0 --port ${PORT:-8000}
  ```
- **Railway Health-Check Path:** `/health`
  - **Public access:** `/health` stays accessible without `AI_SERVICE_API_KEY` so Railway's HTTP health check succeeds.
  - **No secret exposure:** `/health` reports only readiness flags, model/pipeline metadata, and job catalogue counts (`settings.api_key` is excluded from `repr` and never returned).
  - **Recommended Railway health-check timeout / start grace:** Wait at least `60s` for initial startup warmup (`en_core_web_sm` + cached `all-MiniLM-L6-v2` + `svm` model + 906-job catalogue validation).

---

## 3. Environment Variables

| Variable | Required? | Default / Image Value | Purpose |
| --- | --- | --- | --- |
| `PORT` | Injected by Railway | `8000` | Port `uvicorn` binds to on `0.0.0.0`. |
| `AI_SERVICE_API_KEY` | Recommended in production | unset (auth disabled locally) | When set, all inference and data routes (`/nlp/*`, `/career/*`, `/jobs*`, `/resume/extract-pdf`) require either `X-API-Key: <key>`, `X-AI-Service-Key: <key>`, or `Authorization: Bearer <key>`. `/health` stays public. |
| `HF_HUB_OFFLINE` | Baked into image | `1` | Prevents outbound Hugging Face Hub network calls on container startup/restart. |
| `TRANSFORMERS_OFFLINE` | Baked into image | `1` | Forces `transformers` / `sentence-transformers` to load `all-MiniLM-L6-v2` strictly from `/app/.cache/huggingface`. |
| `HF_HOME` | Baked into image | `/app/.cache/huggingface` | Pre-cached Hugging Face model directory inside the image. |
| `ROLESPRING_WARM_EMBEDDINGS` | Optional | `true` | Warms `all-MiniLM-L6-v2` and taxonomy embeddings during FastAPI `lifespan` startup. |
| `ROLESPRING_DEFAULT_CAREER_MODEL` | Optional | `svm` | Default career classifier (`svm`, `traditional`, `naive_bayes`, `bilstm`). |
| `ROLESPRING_MAX_PDF_BYTES` | Optional | `5242880` (5 MB) | Max accepted PDF upload size in bytes. |
| `ROLESPRING_MAX_PDF_PAGES` | Optional | `25` | Max accepted PDF page count. |
| `ROLESPRING_JOBS_PATH` | Optional | `ai_service/data_pipeline/outputs/jobs_clean.jsonl` | Override path if `jobs_clean.jsonl` is stored on a Railway Volume. |
| `ROLESPRING_ARTIFACTS_DIR` | Optional | `ai_service/career_models/artifacts` | Override path for trained model artifacts. |

---

## 4. Expected Resource & Memory Requirements

- **Estimated Container Image Size:** **~1.2–1.6 GB** (uses `python:3.12-slim` + CPU-only `torch==2.4.1`, avoiding ~2.5 GB of Linux CUDA libraries, plus `spacy`, `en_core_web_sm`, `sentence-transformers`, `scikit-learn`, `scipy`, `pandas`, pre-cached `all-MiniLM-L6-v2`, and `48 MB` of `ai_service/` code/artifacts/catalogue).
- **Estimated Runtime Memory (RAM):**
  - Baseline steady-state with `all-MiniLM-L6-v2` + `en_core_web_sm` + `tfidf_linear_svm` + `JobCatalog`: **~700 MB – 1.2 GB RSS** (can spike higher temporarily if `bilstm` or concurrent PDF/NLP requests run).
  - **Recommended Railway Memory Allocation:** **At least 2 GB RAM** (512 MB hobby limits risk OOM during `lifespan` warmup + PyTorch/SentenceTransformer inference).
- **CPU:** 1–2 vCPU recommended for low-latency PDF extraction, spaCy tokenization, and embedding similarity queries.

# RoleSpring Deployment Checklist (Phase 4A)

This guide documents production deployment configuration for RoleSpring across **Neon PostgreSQL**, **Railway (or an alternate >=1 GB container host)**, and **Vercel**, plus **zero-budget constraints**. Do **not** commit real secrets to Git.

---

## 1. Neon PostgreSQL Configuration
1. Use the existing Neon project (Free plan: `1 GB` storage/project, `100 CU-hours/month`, `5 GB` egress/month, scale-to-zero after 5 min inactivity).
2. Copy both connection strings from the Neon Console:
   - **Pooled (`-pooler`)** -> `DATABASE_URL` (used at runtime by `@prisma/adapter-pg` in `server/db.ts`, capped at `max: 5` connections on Vercel).
   - **Direct / Unpooled** -> `DATABASE_URL_UNPOOLED` (used by `prisma.config.ts` for schema migrations).

## 2. Database Migration
Run Prisma migrations using the unpooled direct connection before deploying application code that expects schema updates:
```sh
npx prisma generate
npx prisma migrate deploy
```
*(Never run `prisma migrate reset` or `prisma db push --force-reset` against production.)*

## 3. Railway Python AI Container Deployment
> **Zero-Budget Warning:** `ai_service` loads `torch==2.4.1` (CPU), `all-MiniLM-L6-v2`, `en_core_web_sm`, `scikit-learn`, and `jobs_clean.jsonl`, requiring **~700 MB – 1.2 GB RSS RAM**. Railway's 30-day `$5` trial allows 1 GB RAM, **but Railway's ongoing Free plan ($1/mo credit) caps services at 0.5 GB (512 MB) RAM** — risking OOM crashes during startup warmup. See Section 10 for zero-budget tradeoffs.

1. Connect the repository to Railway using root `/` as the build context and `ai_service/Dockerfile` as the Dockerfile path.
2. Verify root `.gitignore` tracks `ai_service/data_pipeline/outputs/jobs_clean.jsonl` and `.dockerignore` excludes `.env*`, `node_modules/`, `src/`, and `server/`.
3. Configure Railway environment variables:
   - `AI_SERVICE_API_KEY` = strong random secret (shared with Vercel)
   - Optional overrides: `ROLESPRING_DEFAULT_CAREER_MODEL=svm`, `ROLESPRING_WARM_EMBEDDINGS=true` (`PORT` is injected automatically by Railway; `HF_HUB_OFFLINE=1`, `TRANSFORMERS_OFFLINE=1`, `HF_HOME`, and `SENTENCE_TRANSFORMERS_HOME` are baked into the image).
4. Set Railway HTTP Healthcheck Path to `/health` with start timeout >= `60s`.
5. Generate a public/private Railway domain URL for `AI_SERVICE_URL`.

### Local Docker Verification (on a machine with Docker installed)
```sh
docker build -f ai_service/Dockerfile -t rolespring-ai .
docker run --rm -p 8000:8000 -e AI_SERVICE_API_KEY="local-test-key" rolespring-ai
curl -fsS http://127.0.0.1:8000/health
curl -i http://127.0.0.1:8000/jobs # expects 401/403 when AI_SERVICE_API_KEY is set
curl -fsS -H "X-API-Key: local-test-key" "http://127.0.0.1:8000/jobs?limit=1"
```

## 4. Vercel Frontend & Express Serverless Deployment
1. Import repository in Vercel (uses `vercel.json`: `buildCommand: "prisma generate && vite build"`, `outputDirectory: "dist"`, SPA fallback excluding `/api/*`).
2. Add **Vercel Environment Variables** (Production & Preview as needed):
   - `DATABASE_URL` (Neon pooled URL)
   - `GEMINI_API_KEY`
   - `AI_SERVICE_URL` (Railway URL, **without** trailing slash; never falls back to localhost in production)
   - `AI_SERVICE_API_KEY` (must match Railway's `AI_SERVICE_API_KEY`)
   - `APP_URL` (primary production URL, e.g. `https://rolespring.vercel.app`)

## 5. Environment Variable Summary

| Variable | Local (`.env`) | Vercel | Railway |
| --- | --- | --- | --- |
| `DATABASE_URL` | Required | Required | Not needed |
| `DATABASE_URL_UNPOOLED` | Migrations | Optional (CI) | Not needed |
| `GEMINI_API_KEY` | Optional | Recommended | Not needed |
| `AI_SERVICE_URL` | `http://127.0.0.1:8000` | Required | Not needed |
| `AI_SERVICE_API_KEY` | Optional | Required | Required |
| `APP_URL` | `http://localhost:3000` | Required | Not needed |
| `PORT` | `3000` | Managed | Injected |

## 6. AI Service Connectivity
- Express (`server/aiClient.ts`) forwards requests server-to-server to `${AI_SERVICE_URL}` attaching `X-API-Key: ${AI_SERVICE_API_KEY}`.
- Vercel caps Serverless Function request payloads at `4.5 MB`, so PDF extraction is enforced at `4 MB` (`VERCEL_MAX_PDF_BYTES`) on Vercel vs `5 MB` locally.

## 7. Authentication & Cookie Configuration
- `POST /api/auth/register` and `POST /api/auth/login` issue `HttpOnly`, `SameSite=Lax` `rs_session` cookies, automatically marked `Secure` on Vercel/HTTPS.
- All user data, Gemini AI (`/api/ai/roadmap`, `/api/ai/resume-analyze`, `/api/ai/interview`), and FastAPI proxy endpoints (`/api/ai/nlp/*`, `/api/ai/career/*`, `/api/ai/resume/extract-pdf`, `/api/jobs*`) enforce authenticated session verification via `requireAuth`, CSRF `Origin`/`Referer` validation (`requireSameOrigin`) on writes, and per-user rate limits.
- Only `/api/ai/health` (plus auth registration/login/logout endpoints) remain callable without an existing session.

## 8. Post-Deploy Production Smoke Tests
Replace `https://YOUR_APP` and `https://YOUR_AI`:
```sh
# 1. Public health endpoints return 200 (never leak keys)
curl -fsS https://YOUR_AI/health
curl -fsS https://YOUR_APP/api/ai/health

# 2. Protected routes reject unauthenticated access with 401
curl -i https://YOUR_APP/api/profile
curl -i https://YOUR_APP/api/jobs
curl -i -X POST https://YOUR_APP/api/ai/roadmap -H "Content-Type: application/json" -d '{"role":"Software Engineer"}'
```
Then open `https://YOUR_APP` in a browser and verify: register -> refresh (session persists) -> edit profile -> generate/check roadmap -> analyze resume/PDF -> mock interview -> logout -> login again and verify data recovery.

## 9. Rollback Considerations
- **Vercel:** Instantly promote the previous healthy deployment in **Vercel Dashboard -> Deployments -> Instant Rollback**.
- **Railway:** Roll back to the previous image deployment in **Railway -> Deployments -> Rollback**.
- **Database:** Keep migrations additive; avoid destructive column/table drops before old app revisions are retired.

## 10. Zero-Budget Hosting Feasibility Notes
- **Vercel Hobby (`$0`, no card)** and **Neon Free (`$0`, no card)** sustainably fit RoleSpring's frontend, Express API, and PostgreSQL database within free monthly limits.
- **Bottleneck — Python AI Container (`ai_service`):** Requires `~700 MB – 1.2 GB` RAM for PyTorch CPU + `all-MiniLM-L6-v2` + `en_core_web_sm`.
  - Railway Free (`0.5 GB` RAM after 30-day `$5` trial), Render Free (`512 MB`), and Koyeb Free (`512 MB`) cannot reliably keep this container below 512 MB without OOM risk.
  - Hugging Face Spaces CPU Basic (`16 GB` RAM) requires a `$9/mo` PRO plan for Docker SDK spaces.
  - Google Cloud Run Always Free supports `1–2 GiB` containers with scale-to-zero, **but requires attaching a billing card**.
- **Zero-cost paths if no billing card can be attached:**
  1. Deploy Vercel + Neon (`$0`) immediately and run `ai_service` using Railway's 30-day `$5` trial for time-boxed demos/testing (Gemini + persistence features remain functional even if `ai_service` is paused, returning graceful `503` notices for NLP/job matching); OR
  2. Attach a billing card solely for Google Cloud Run Always Free with budget alerts/max-instances capped; OR
  3. Reduce `ai_service` memory below 512 MB in a future optimization phase (e.g., TF-IDF-only skill matching without `torch`/`sentence-transformers` at runtime).

<div align="center">

# RoleSpring

**Resume analysis, skill-gap matching and personalised career roadmaps in one workspace.**

[![React](https://img.shields.io/badge/React-19-20232A?logo=react&logoColor=61DAFB)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-6-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Express](https://img.shields.io/badge/Express-4-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A5%2020-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-Python_3.12-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Neon-4169E1?logo=postgresql&logoColor=white)](https://neon.tech/)
[![Prisma](https://img.shields.io/badge/Prisma-7-2D3748?logo=prisma&logoColor=white)](https://www.prisma.io/)
[![Gemini](https://img.shields.io/badge/Google_Gemini-AI_generation-8E75B2?logo=googlegemini&logoColor=white)](https://ai.google.dev/)
[![Vercel](https://img.shields.io/badge/Hosted_on-Vercel-000000?logo=vercel&logoColor=white)](https://vercel.com/)
[![Render](https://img.shields.io/badge/AI_service-Render-46E3B7?logo=render&logoColor=black)](https://render.com/)

[Live application](https://rolespring-dusky.vercel.app/) ·
[Features](#features) ·
[Architecture](#architecture) ·
[Getting started](#getting-started) ·
[Deployment](#deployment) ·
[Technical evaluation](#technical-evaluation)

</div>

---

## Table of contents

1. [Overview](#overview)
2. [Problem and approach](#problem-and-approach)
3. [Features](#features)
4. [Screenshots](#screenshots)
5. [Technology stack](#technology-stack)
6. [Architecture](#architecture)
7. [Authentication and sessions](#authentication-and-sessions)
8. [API reference](#api-reference)
9. [Data model](#data-model)
10. [Repository structure](#repository-structure)
11. [Getting started](#getting-started)
12. [Environment variables](#environment-variables)
13. [Deployment](#deployment)
14. [Technical evaluation](#technical-evaluation)
15. [Demo account](#demo-account)
16. [Roadmap](#roadmap)
17. [Contributing](#contributing)
18. [License](#license)

---

## Overview

Role Spring is a full-stack career development platform for students and early-career job seekers. A signed-in user keeps a profile (target role, experience level, skills and learning goals) and works through five areas of a single dashboard:

| Tab | Purpose |
| --- | --- |
| **Overview** | Profile summary, progress indicators and shortcuts into the other tabs |
| **Roadmap** | Generate and track a three-phase learning roadmap for a target role |
| **Resume** | Paste text or upload a PDF, extract skills, get a career-category signal and AI feedback |
| **Mock Prep** | Practise interview questions and receive a scored critique per answer |
| **Job Matcher** | Browse a curated job catalogue and rank it against your resume or skills |

The system is split into three deployable parts: a React single-page app served together with an Express API on Vercel, a Python FastAPI service for NLP, PDF extraction, career classification and job ranking, and a Neon PostgreSQL database accessed through Prisma. Google Gemini generates roadmaps, resume feedback and interview feedback.

**Live application:** <https://rolespring-dusky.vercel.app/>
**AI service (FastAPI):** <https://rolespring-ai.onrender.com> (public health endpoint: `/health`)

## Problem and approach

| Problem | How RoleSpring addresses it |
| --- | --- |
| Career advice is generic and detached from the skills a person actually has. | Skills are extracted from the user's resume and normalised against a taxonomy, so roadmaps and job matches are built from their real profile. |
| It is hard to see which skills are missing for a target job. | Resume or skill lists are matched against curated job postings; matched, missing and related skills are reported per job. |
| Resumes arrive as PDFs, but most tools need pasted text. | PDFs are uploaded, validated, and converted to text by the AI service. |
| Progress and practice are not retained between sessions. | Resume analyses, roadmaps (including ticked-off actions) and interview sessions are saved per user in PostgreSQL. |
| Language models alone can drift from the user's data. | Gemini prompts are enriched with extracted skills, learning goals, market-gap skills and the classifier's prediction. |

## Features

Status legend: **Implemented** means the feature exists in the source code. **Production-verified** is used only where the maintainers have tested it on the deployed system.

| Feature | What it does | Where it lives | Status |
| --- | --- | --- | --- |
| Account registration and sign-in | Email and password accounts, "Remember me", session restore on page refresh, logout | `server/authRoutes.ts`, `server/auth.ts`, `src/components/LoginForm.tsx` | Implemented |
| Profile management | Target role, experience level, skills and learning goals stored per user | `GET/PATCH /api/profile` | Implemented |
| Resume PDF upload and extraction | Upload a PDF, validate it, extract text server-side with `pypdf`, then feed the text into analysis | `POST /api/ai/resume/extract-pdf` to FastAPI `/resume/extract-pdf` | Implemented, production-verified |
| Skill extraction and normalisation | Four-stage matching (exact, alias, fuzzy, semantic) against a canonical skill taxonomy, with evidence and confidence | `ai_service/nlp_engine/` | Implemented |
| Career-category prediction | Classifies resume text into one of seven career categories (SVM by default) | `POST /api/ai/career/predict` | Implemented |
| AI resume feedback | Overall score, grammar rating, impact score, critique, rewritten bullet points and suggested keywords from Gemini | `POST /api/ai/resume-analyze` | Implemented |
| Career roadmap | Gemini generates exactly three phases with skills, resources and action items; actions can be ticked off and progress is saved | `POST /api/ai/roadmap`, `/api/roadmaps` | Implemented |
| Mock interview | Preset questions for three roles; each answer is scored out of 10 with strengths, improvements and a model answer | `POST /api/ai/interview`, `/api/interviews` | Implemented |
| Job catalogue browsing | Filter 906 curated postings by category, experience level, skill, location and free text, with pagination | `GET /api/jobs` | Implemented |
| Job matching and ranking | Rank catalogue jobs from resume text and/or candidate skills; shows matched, missing and related skills and a rank score; missing skills can be added to learning goals | `POST /api/jobs/match` | Implemented in source (see note) |
| Saved history | List, reopen and delete saved resume analyses, roadmaps and interview sessions | `/api/resumes`, `/api/roadmaps`, `/api/interviews` | Implemented |
| Dashboard summary | Aggregated progress figures for the Overview tab | `GET /api/dashboard` | Implemented |

> **Job Matcher note.** The job matching feature is implemented in the source code and covered by unit and API tests in the repository. It has not been independently verified in production for this documentation.

### Behaviour when Gemini is not configured

If `GEMINI_API_KEY` is unset, the three Gemini routes return HTTP 400 and the frontend falls back to local behaviour:

- **Roadmap:** a template-based generator (`buildOfflineFallbackRoadmap`) builds a roadmap from the user's skills, goals and market gaps.
- **Resume feedback:** a fixed, pre-written sample feedback is shown. It is **not** an analysis of the user's resume.
- **Interview scoring:** a local simulator returns a randomly chosen score between 6 and 9 with templated replies. It is **not** an evaluation of the answer.

These fallbacks exist so the interface remains usable in development. They should not be treated as AI output.

## Screenshots

<p align="center">
  <img src="docs/screenshots/sign-in.png" alt="RoleSpring sign-in screen with the road-motif landing artwork" width="49%">
  <img src="docs/screenshots/create-account.png" alt="RoleSpring account creation form with full name, target role, email and password" width="49%">
</p>
<p align="center"><em>Sign in and create account. Registration captures a name, target role, email and password.</em></p>

> **Sign-in screen note.** The Google, Apple and GitHub buttons and the "Forgot password?" link are interface placeholders: each shows a "not configured" or "not enabled yet" message when clicked. Email-and-password authentication is the only implemented sign-in method.

<br>

<p align="center">
  <img src="docs/screenshots/dashboard-overview.png" alt="Dashboard overview with target career, match level, next steps, career map and skills" width="92%">
</p>
<p align="center"><em>Overview: target career, match level, next steps, the career map and the skills panel.</em></p>

<br>

<p align="center">
  <img src="docs/screenshots/career-roadmap-generator.png" alt="Roadmap tab with target career goal, experience level, skills and learning goals" width="92%">
</p>
<p align="center"><em>Roadmap: set the target role, experience level, skills and learning goals, then generate a three-phase pathway.</em></p>

<br>

<p align="center">
  <img src="docs/screenshots/resume-analyzer-pdf-upload.png" alt="Resume tab with PDF upload, extracted text editor and saved analyses" width="92%">
</p>
<p align="center"><em>Resume: PDF upload with editable extracted text, analysis actions and saved analyses. Personal details in this capture are blurred.</em></p>

<br>

<p align="center">
  <img src="docs/screenshots/mock-interview-session.png" alt="Mock Prep chat room showing an interview question, an answer and a scored critique" width="92%">
</p>
<p align="center"><em>Mock Prep: interview question, answer and a scored critique panel.</em></p>

<br>

<p align="center">
  <img src="docs/screenshots/job-matcher-results.png" alt="Job Matcher showing the 906-posting catalogue with filters and a job detail panel" width="92%">
</p>
<p align="center"><em>Job Matcher: the 906-posting catalogue with search, location, category, experience and skill filters, and a job detail panel.</em></p>

## Technology stack

This section was compiled by auditing `package.json`, `package-lock.json`, the Python requirements files, the Prisma schema and the deployment configuration, and by checking that each technology is actually imported or configured in the source.

**How to read versions.** JavaScript versions are the **locked** versions in `package-lock.json` (the manifest constraint is shown where it differs). Python has no lockfile, so versions are the **pins or constraints** in `ai_service/api/requirements.txt`; where only a range is declared, the range is shown and the resolved production version is not claimed. Versions the repository does not specify (the PostgreSQL engine version, the Node.js version on Vercel) are deliberately not stated.

### Platform roles at a glance

Several of the names below are often confused. They sit at different layers:

| Technology | Layer | What it is in RoleSpring | What it is not |
| --- | --- | --- | --- |
| **PostgreSQL** | Database engine | The relational database engine that stores users, sessions and saved results (`provider = "postgresql"` in the Prisma schema) | Not a hosting service and not an ORM |
| **Neon** | Managed PostgreSQL hosting | Hosts the PostgreSQL database; provides the pooled and direct connection strings used as `DATABASE_URL` and `DATABASE_URL_UNPOOLED` | Not the application's data-access code |
| **Prisma** | ORM and database access layer | Defines the schema, applies migrations and generates the typed client the Express server uses to query PostgreSQL, through `@prisma/adapter-pg` and the `pg` driver | Not a database and not a host |
| **Vercel** | Application hosting | Serves the built React app and runs the Express API as a serverless function (`api/index.ts`) | Does not host the database or the Python service |
| **Render** | AI service hosting | Runs the Python FastAPI service as a container built from `ai_service/Dockerfile` | Does not serve the web app |
| **Google Gemini** | Generative AI provider | Called server-side from Express to generate roadmaps, resume feedback and interview feedback | Not the NLP, classification or job-ranking code, which runs inside the Python service on locally stored models |

### 1. Frontend: frameworks, language, styling and animation

| Technology | Version | Role |
| --- | --- | --- |
| React and React DOM | 19.3.1 (declared `^19.0.1`) | UI framework for the single-page app |
| TypeScript | 5.8.3 (`~5.8.2`) | Language for the frontend, Express backend and tests |
| Vite | 6.4.6 (`^6.2.3`) | Dev server (as Express middleware locally) and production bundler for the frontend |
| `@vitejs/plugin-react` | 5.2.0 | React support in Vite |
| Tailwind CSS with `@tailwindcss/vite` | 4.3.5 | Utility-first styling; CSS-first configuration through `@theme` in `src/index.css` |
| Motion (`motion`) | 12.43.0 | Component animation |
| `lucide-react` | 0.546.0 | Icon set |
| Google Fonts: Inter, Outfit, Plus Jakarta Sans, JetBrains Mono | n/a | Typography, loaded at runtime from `fonts.googleapis.com` via `src/index.css` |

Tab navigation uses local component state. The app does not use a client-side router, a state-management library or a component library.

### 2. Backend: frameworks, runtimes and languages

| Technology | Version | Role |
| --- | --- | --- |
| Node.js | `>=20.0.0` (`engines`) | Runtime for the Express API; the exact version on Vercel is not pinned in the repository |
| Express | 4.22.3 (`^4.21.2`) | HTTP API: auth, persistence, Gemini routes and the AI proxy. `express.raw` receives PDF uploads; no multipart library is used |
| TypeScript | 5.8.3 | Backend language |
| `dotenv` | 17.4.2 | Loads `.env` for local runs and Prisma CLI |
| Python | 3.12 (`python:3.12-slim` image) | Runtime for the AI service |
| FastAPI | `>=0.115.0,<1.0` | AI service web framework |
| Uvicorn (`uvicorn[standard]`) | `>=0.30.0,<1.0` | ASGI server for FastAPI |
| Pydantic | `>=2.7.0,<3.0` | Request and response validation in the AI service |
| `python-multipart` | `>=0.0.12,<1.0` | Required by FastAPI for the `UploadFile` PDF endpoint |
| `pypdf` | `>=5.0.0,<8.0` | PDF text extraction (text-based PDFs only) |

### 3. Database, hosting and ORM

| Technology | Version | Role |
| --- | --- | --- |
| PostgreSQL | Not pinned in the repository (set by the Neon project) | Relational database engine |
| Neon | n/a (managed service) | Managed PostgreSQL hosting with pooled and direct endpoints |
| Prisma (`prisma` CLI and `@prisma/client`) | 7.10.1 | ORM: schema (`prisma/schema.prisma`), migrations (`prisma migrate deploy`), generated client (`prisma-client-js`) |
| `@prisma/adapter-pg` | 7.10.1 | Connects the Prisma client to PostgreSQL through the `pg` driver |
| `pg` (node-postgres) | 8.23.1 | PostgreSQL driver and connection pool (up to 5 connections on Vercel, 10 elsewhere) |
| `@neon/config` | 1.14.17 | Used only by `neon.ts`, a Neon project configuration file (branch TTL policy for non-default branches; `auth: false`). It is project tooling, not runtime code |

### 4. AI APIs and machine learning / NLP libraries

| Technology | Version | Role |
| --- | --- | --- |
| Google Gemini API via `@google/genai` | 2.32.0 (`^2.4.0`) | Generative AI: roadmaps, resume feedback, interview feedback. Model `gemini-3.5-flash` as configured in `server/app.ts`; responses are constrained with a JSON response schema |
| spaCy with `en_core_web_sm` | `>=3.7.2,<3.9` (model downloaded unpinned at image build) | Tokenisation, sentence segmentation and linguistic filtering of candidate skill phrases; falls back to a blank English pipeline |
| `sentence-transformers` | 3.4.1 | Loads `all-MiniLM-L6-v2` for the semantic stage of skill matching |
| `transformers` | 4.47.1 | Hugging Face model support required by `sentence-transformers` |
| RapidFuzz | `>=3.6.0,<4.0` | Fuzzy-matching stage of skill normalisation |
| PyTorch | 2.4.1 (CPU wheel in the Docker image) | BiLSTM career model and the backend for the embedding model |
| scikit-learn | 1.9.1 | TF-IDF vectorisation and the Linear SVM (default), Logistic Regression and Naive Bayes classifiers |
| `joblib` | 1.4.2 | Loads the serialised scikit-learn models |
| NumPy 2.1.1, pandas 2.2.3 | pinned | Numerical and tabular code imported by the model-loading modules |
| SciPy | 1.18.1 | Pinned numerical dependency of scikit-learn (not imported directly) |
| `jsonschema` | 4.23.0 | Validates the shared JSON-schema contracts for model and API payloads |

The trained classifiers (`svm`, `traditional`, `naive_bayes`, `bilstm`) and the 906-record job catalogue ship inside the repository and are loaded by the AI service at startup. They are separate from Gemini: classification, skill extraction and job ranking do not call a hosted model API.

### 5. Authentication, security and session management

| Technology or mechanism | Version | Role |
| --- | --- | --- |
| Argon2id via `@node-rs/argon2` | 2.2.2 | Password hashing (19 456 KiB memory, time cost 2, parallelism 1) |
| Server-side sessions in PostgreSQL | n/a | Custom implementation: random 32-byte token from Node `crypto`, SHA-256 hash stored in the `Session` table |
| `rs_session` cookie | n/a | `HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS or Vercel; 24 hours, or 14 days with "Remember me" |
| Origin and Referer checks | n/a | Custom CSRF defence on state-changing requests |
| In-process rate limiting | n/a | Custom limiter (per user or IP); counters are per instance |
| Input validation | n/a | Hand-written Express validators, Pydantic and `jsonschema` in the AI service |
| Shared secret (`X-API-Key`) | n/a | Authenticates Express to the FastAPI service when `AI_SERVICE_API_KEY` is set |
| TLS | n/a | Provided by the hosting platforms; not configured in application code |

The app does not use JWTs, Passport or a third-party identity provider. The Express app does not configure security-header middleware (for example Helmet).

### 6. Deployment, hosting, containers and infrastructure

| Technology | Version | Role |
| --- | --- | --- |
| Vercel | n/a | Hosts the static React build (`dist/`) and runs Express as a serverless function; configured by `vercel.json` (build command `prisma generate && vite build`, rewrites for `/api/*` and SPA fallback) |
| Render | n/a | Hosts the Python FastAPI AI service |
| Docker | n/a | `ai_service/Dockerfile` on `python:3.12-slim`: CPU-only PyTorch, `en_core_web_sm`, build-time cache of `all-MiniLM-L6-v2`, offline Hugging Face flags, non-root user, `/health` health check, `ROLESPRING_WARM_EMBEDDINGS=false` |
| Neon | n/a | Managed PostgreSQL (see section 3) |
| Hugging Face Hub, PyTorch wheel index | n/a | Build-time downloads for the embedding model and CPU PyTorch; model loading at runtime is configured to be offline |
| esbuild | 0.25.12 | Bundles `server.ts` to `dist/server.cjs` for the Node (`npm start`) mode; not part of the Vercel build command in `vercel.json` |
| GitHub | n/a | Source hosting. The repository contains no CI workflows |

### 7. Testing and development tools

| Technology | Version | Role |
| --- | --- | --- |
| Node.js test runner (`node:test`, `node:assert`) | built in | Frontend utility and API-client tests and server tests, run through `tsx` |
| `tsx` | 4.23.15 | Runs TypeScript directly: dev server (`npm run dev`) and test runs |
| TypeScript compiler | 5.8.3 | Type-checking via `npm run lint` (`tsc --noEmit`) |
| `@types/node`, `@types/express`, `@types/pg` | 22.20.7, 4.17.25, 8.23.1 | Type declarations |
| Prisma CLI | 7.10.1 | `prisma generate` (runs on `postinstall`) and `prisma migrate deploy` |
| pytest | `>=8.0.0,<10.0` | Python test suites for the AI service, NLP engine, career models and data pipeline |
| `httpx` | `>=0.27.0,<1.0` | HTTP client used with the FastAPI test client |
| pandas, matplotlib, seaborn | 2.2.3, 3.11.2, 0.13.2 | Dataset preparation, evaluation reports and exploratory charts in `career_models` and `data_pipeline`; not part of the production image (`matplotlib` and `seaborn` are not in `ai_service/api/requirements.txt`) |

`pytest` and `httpx` are listed in the AI service requirements, so they are also installed in the container image, although they are test-only.

The repository does not include ESLint, Prettier, Jest, Vitest, Playwright or CI workflow configuration.

### Present in the repository but not active production components

| Item | Why it is not counted |
| --- | --- |
| Railway | Historical hosting target mentioned in older documents and comments; production uses Render |
| AWS Elastic Beanstalk (`Procfile`, `.ebextensions/`) | Alternative Node-host configuration; not the production deployment |
| `autoprefixer` 10.7.1 | Installed as a dev dependency but no PostCSS configuration references it; Tailwind 4's Vite plugin handles CSS processing |
| `@neon/env` 2.1.20 | Declared in `package.json` but not imported anywhere |
| `DISABLE_HMR` handling in `vite.config.ts` | Development-environment toggle, not a production technology |

### How the technologies work together

```mermaid
flowchart TB
    subgraph client["Browser"]
        ui["React 19 + TypeScript<br/>Vite build, Tailwind 4, Motion"]
    end

    subgraph vercel["Vercel: application hosting"]
        express["Express 4 on Node 20+<br/>sessions, validation, proxy"]
        prisma["Prisma 7 client<br/>@prisma/adapter-pg + pg"]
    end

    subgraph neon["Neon: managed PostgreSQL hosting"]
        pg[("PostgreSQL<br/>relational engine")]
    end

    subgraph render["Render: AI service hosting"]
        fastapi["FastAPI + Uvicorn<br/>Python 3.12 in Docker"]
        ml["spaCy, RapidFuzz,<br/>sentence-transformers, PyTorch,<br/>scikit-learn, pypdf"]
    end

    gemini{{"Google Gemini<br/>generative AI provider"}}

    ui -->|"/api/* + session cookie"| express
    express --> prisma
    prisma -->|"SQL via pg pool"| pg
    express -->|"@google/genai"| gemini
    express -->|"HTTPS + X-API-Key"| fastapi
    fastapi --- ml
```

1. The browser loads the React build from Vercel and calls same-origin `/api/*` routes. Authentication uses the `rs_session` cookie, validated by Express against a hashed token in PostgreSQL.
2. Express runs on Vercel as a serverless function. It validates input, then does one of three things: read or write data through **Prisma**, call **Gemini** for generated text, or proxy to the Python service.
3. **Prisma** is the data-access layer. It issues SQL through the `pg` pool to **PostgreSQL**, which is hosted by **Neon**. The schema and migrations live in the repository; the data lives in Neon.
4. The **FastAPI** service on **Render** performs PDF extraction, skill extraction, career classification and job ranking with locally bundled models. It is reached only from Express, using a shared key.
5. **Gemini** and the Python models serve different purposes: Gemini writes natural-language output, while the Python service produces structured, reproducible signals (extracted skills, category scores, ranked jobs) that are also fed into Gemini prompts.

## Architecture

```mermaid
flowchart LR
    user(["User's browser"])

    subgraph vercel["Vercel"]
        spa["React SPA<br/>static build in dist/"]
        api["Express API<br/>serverless function api/index.ts"]
    end

    subgraph render["Render"]
        ai["FastAPI AI service<br/>ai_service/api"]
        nlp["NLP engine<br/>spaCy, MiniLM, RapidFuzz"]
        pdf["PDF extraction<br/>pypdf"]
        ml["Career models<br/>SVM, LR, NB, BiLSTM"]
        jobs[("Job catalogue<br/>jobs_clean.jsonl<br/>906 records, in memory")]
    end

    neon[("Neon PostgreSQL<br/>Prisma schema")]
    gemini{{"Google Gemini API"}}

    user -->|"HTTPS"| spa
    spa -->|"fetch /api/*<br/>rs_session cookie"| api
    api -->|"Prisma + pg pool"| neon
    api -->|"roadmap, resume feedback,<br/>interview feedback"| gemini
    api -->|"server-to-server HTTPS<br/>X-API-Key header"| ai
    ai --- nlp
    ai --- pdf
    ai --- ml
    ai --- jobs
```

### How the parts communicate

**Browser to Express.** The React app calls relative `/api/...` URLs. On Vercel, `vercel.json` rewrites `/api/(.*)` to the single serverless handler `api/index.ts`, which restores the original path and hands the raw request stream to the Express app (body parsing is disabled at the platform level so multipart PDF uploads work). All other paths fall back to `index.html`. Locally, `server.ts` runs the same Express app with Vite as middleware on one port.

**Express to Neon.** `server/db.ts` creates a `pg` connection pool (maximum 5 connections on Vercel, 10 elsewhere) and a Prisma client through `@prisma/adapter-pg`. Both are cached on `globalThis` so warm serverless invocations reuse them.

**Express to Gemini.** Three routes build a prompt, call `gemini-3.5-flash` (the model name configured in `server/app.ts`) with a response schema, and return the parsed JSON. The API key never leaves the server.

**Express to FastAPI.** `server/aiClient.ts` forwards validated requests to `AI_SERVICE_URL` and attaches `X-API-Key` when `AI_SERVICE_API_KEY` is set. It enforces a request timeout (15 000 ms by default, configurable with `AI_SERVICE_TIMEOUT_MS`) and maps failures to structured errors such as `AI_SERVICE_UNAVAILABLE` (503), `AI_SERVICE_TIMEOUT` (504) and `AI_VALIDATION_ERROR` (422). In production the client never falls back to `localhost`: if `AI_SERVICE_URL` is missing, proxy routes return 503.

**FastAPI internals.** At startup the service loads the JSON-schema contracts and skill taxonomy, the NLP pipeline, the default career model and the job catalogue, and exposes their readiness through `/health`. Missing artefacts degrade the service (`"status": "degraded"`) instead of crashing it.

### Resume PDF workflow

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant E as Express (Vercel)
    participant F as FastAPI (Render)
    participant G as Gemini
    participant D as Neon

    B->>E: POST /api/ai/resume/extract-pdf (multipart, field "file")
    Note over E: Same-origin check, session check, rate limit,<br/>size limit, %PDF- signature check
    E->>F: POST /resume/extract-pdf (X-API-Key)
    Note over F: pypdf extraction, rejects encrypted PDFs,<br/>page and size limits, text normalisation
    F-->>E: extracted text, page count, character count
    E-->>B: extracted text, page count, character count
    Note over B: User reviews the text and runs the analysis
    par Skills and career signal
        B->>E: POST /api/ai/nlp/extract-skills and /api/ai/career/predict
        E->>F: skill extraction and SVM prediction
        F-->>E: canonical skills, career category scores
    and AI feedback
        B->>E: POST /api/ai/resume-analyze
        E->>G: prompt with resume text and target role
        G-->>E: structured feedback JSON
    end
    B->>E: POST /api/resumes (save analysis)
    E->>D: insert ResumeAnalysis
```

The upload and extraction step has been tested successfully in production by the maintainers. The pasted-text path skips the upload and starts at the analysis step. In the frontend, skill extraction and career prediction run alongside the Gemini request, and a failure in one does not block the others.

### Limits enforced in code

| Limit | Value | Source |
| --- | --- | --- |
| JSON body (general) | 512 KB | `server/app.ts` |
| Gemini fields | resume text 100 000 chars; answer 15 000; question 2 000; role 120 | `server/app.ts` |
| AI proxy JSON payload | 200 000 bytes; text fields 100 000 chars; skill lists 500 items | `server/aiRoutes.ts` |
| PDF upload | 5 MB locally, 4 MB on Vercel (platform request cap) | `server/aiClient.ts` |
| PDF pages / extracted text | 25 pages / 100 000 characters | `ai_service/api/config.py`, `pdf_extractor.py` |
| Rate limits (per 15 min, per user or IP) | Gemini routes 30; AI proxy routes 60; job catalogue reads 120; register 10; login 20 | `server/app.ts`, `aiRoutes.ts`, `authRoutes.ts` |
| List endpoints | `limit` between 1 and 50 | `server/persistence.ts` |

Rate limiters keep counters in process memory, so on serverless hosting each warm instance counts separately.

## Authentication and sessions

- **Registration and login** accept email and password (8 to 128 characters). Emails are normalised; a duplicate email returns 409.
- **Password hashing** uses Argon2id (19 456 KiB memory, time cost 2, parallelism 1). For unknown emails the server performs a dummy verification to even out response time.
- **Sessions** are server-side. A random 32-byte token is generated per login; only its SHA-256 hash is stored in the `Session` table. Expired sessions are cleaned up opportunistically at most once an hour.
- **Cookie:** `rs_session`, `HttpOnly`, `SameSite=Lax`, and `Secure` on Vercel or HTTPS. Lifetime is 24 hours by default or 14 days with "Remember me".
- **CSRF defence:** state-changing requests are checked against `Origin`/`Referer` (allowing the request host, `APP_URL` and `VERCEL_URL`). Requests that send neither header, such as non-browser clients, are allowed through this check but still require a valid session cookie.
- **Session restore:** on load the SPA calls `GET /api/auth/me`; an expired session returns `SESSION_EXPIRED` and the cookie is cleared.
- **Sign-in methods:** email and password only. The Google, Apple and GitHub buttons and the "Forgot password?" link on the sign-in screen are placeholders that display a "not configured" or "not enabled yet" message.
- **Route protection:** profile, saved data, Gemini routes, AI proxy routes and job routes require a session. Only registration, login, logout and `GET /api/ai/health` are callable without one.

## API reference

### Express API

All routes below are under the Express app. "Auth" means a valid `rs_session` cookie is required. "Origin check" means the same-origin CSRF check applies (non-GET requests).

| Method and path | Auth | Purpose |
| --- | :---: | --- |
| `POST /api/auth/register` | No | Create account and start a session |
| `POST /api/auth/login` | No | Start a session |
| `POST /api/auth/logout` | No | End the session and clear the cookie |
| `GET /api/auth/me` | Yes | Current user |
| `GET /api/profile` · `PATCH /api/profile` | Yes | Read or update profile |
| `GET /api/resumes` · `POST /api/resumes` | Yes | List or save resume analyses |
| `GET /api/resumes/:id` · `DELETE /api/resumes/:id` | Yes | Read or delete one analysis |
| `GET /api/roadmaps` · `POST /api/roadmaps` | Yes | List or save roadmaps |
| `GET /api/roadmaps/:id` · `PATCH /api/roadmaps/:id` · `DELETE /api/roadmaps/:id` | Yes | Read, update (for example ticked actions) or delete |
| `GET /api/interviews` · `POST /api/interviews` | Yes | List or save interview sessions |
| `GET /api/interviews/:id` · `PATCH /api/interviews/:id` | Yes | Read or update a session |
| `GET /api/dashboard` | Yes | Dashboard summary |
| `POST /api/ai/roadmap` | Yes | Gemini roadmap generation |
| `POST /api/ai/resume-analyze` | Yes | Gemini resume feedback |
| `POST /api/ai/interview` | Yes | Gemini answer scoring |
| `POST /api/ai/resume/extract-pdf` | Yes | PDF upload, proxied to FastAPI |
| `POST /api/ai/nlp/extract-skills` | Yes | Skill extraction, proxied |
| `POST /api/ai/nlp/normalize-skills` | Yes | Skill normalisation, proxied |
| `POST /api/ai/nlp/match-skills` | Yes | Candidate-to-required skill matching, proxied |
| `POST /api/ai/career/predict` | Yes | Career-category prediction, proxied (optional `model_type` query) |
| `GET /api/jobs` | Yes | Job catalogue query, proxied |
| `POST /api/jobs/match` | Yes | Job ranking, proxied |
| `GET /api/ai/health` | No | AI service readiness, proxied |

### FastAPI service

| Method and path | Protected | Purpose |
| --- | :---: | --- |
| `GET /health` | No | Readiness of NLP, career models and job catalogue, plus version and catalogue counts |
| `POST /resume/extract-pdf` | Yes | PDF text extraction |
| `POST /nlp/extract-skills` | Yes | Extract and normalise skills from text |
| `POST /nlp/normalize-skills` | Yes | Map free-text skills to canonical taxonomy entries |
| `POST /nlp/match-skills` | Yes | Compute matched, missing and related skills |
| `POST /career/predict` | Yes | Career-category scores (`svm`, `traditional`, `naive_bayes` or `bilstm`) |
| `GET /jobs` | Yes | Filter and paginate the catalogue (`limit` 1 to 100) |
| `POST /jobs/match` | Yes | Rank catalogue jobs for a candidate |

"Protected" routes require the shared secret when `AI_SERVICE_API_KEY` is set on the service, sent as `X-API-Key`, `X-AI-Service-Key` or `Authorization: Bearer`. When the variable is unset, protection is disabled, which is intended for local development only.

## Data model

Defined in [`prisma/schema.prisma`](prisma/schema.prisma) and created by one migration (`prisma/migrations/20261206104545_init`).

| Model | Holds |
| --- | --- |
| `User` | Name, unique email, Argon2id password hash, target role, experience level, skills, learning goals, progress counters |
| `Session` | SHA-256 token hash, expiry and last-seen timestamps; cascades on user deletion |
| `ResumeAnalysis` | Resume text, optional PDF metadata (filename, page and character count), Gemini feedback, NLP result and career prediction as JSON |
| `CareerRoadmap` | Role, overview, estimated time, difficulty, phases (JSON) and ticked actions (JSON) |
| `InterviewSession` | Role, current question index, active flag and message history (JSON) |

## Repository structure

```text
rolespring/
├── src/                     React frontend (components, API client, session and sync helpers, tests)
├── server/                  Express app: auth, persistence, Gemini and AI-proxy routes, tests
├── api/index.ts             Vercel serverless entry that wraps the Express app
├── server.ts                Local and Node-production entry (Vite middleware or static dist/)
├── prisma/                  Schema and migrations
├── ai_service/
│   ├── api/                 FastAPI app, PDF extractor, job catalogue, service state, tests
│   ├── nlp_engine/          Skill extraction, normalisation and matching
│   ├── career_models/       Training code, evaluation reports and trained artefacts
│   ├── data_pipeline/       Job-data cleaning pipeline and the curated catalogue
│   ├── shared/              JSON-schema contracts, skill taxonomy, career categories
│   └── Dockerfile           Production image for the AI service
├── docs/screenshots/        Screenshots used in this README
├── vercel.json              Vercel build and rewrite configuration
├── DEPLOYMENT.md            Earlier deployment notes (partly historical, see Deployment)
└── .env.example             Environment variable template (no secrets)
```

## Getting started

### Prerequisites

- Node.js 20 or later
- Python 3.12 for the AI service (the version the container image and pinned model artefacts target)
- A PostgreSQL database. The project uses [Neon](https://neon.tech/); any PostgreSQL URL that the `pg` driver accepts will work for local development.
- Optional: a Gemini API key. Without it the app runs, but AI generation uses the local fallbacks described [above](#behaviour-when-gemini-is-not-configured).

### 1. Install and configure

```bash
git clone https://github.com/vikrantraj2004/rolespring.git
cd rolespring
npm install            # also runs `prisma generate` via the postinstall script
cp .env.example .env   # then edit .env with your own values
```

Set at least `DATABASE_URL`, and `DATABASE_URL_UNPOOLED` if you use a pooled connection string. See [Environment variables](#environment-variables).

### 2. Apply database migrations

```bash
npm run db:migrate     # runs `prisma migrate deploy`
```

Prisma uses `DATABASE_URL_UNPOOLED` for this step and falls back to `DATABASE_URL`.

### 3. Start the Python AI service

```bash
python -m venv .venv-ai
source .venv-ai/bin/activate          # Windows: .venv-ai\Scripts\activate
pip install -r ai_service/api/requirements.txt
python -m spacy download en_core_web_sm
uvicorn ai_service.api.main:app --host 127.0.0.1 --port 8000
```

Run the `uvicorn` command from the repository root. Wait for `http://127.0.0.1:8000/health` to report `"status": "ok"`; the first start loads the embedding model and can take 10 to 15 seconds. Without network access, set `HF_HUB_OFFLINE=1` if the `all-MiniLM-L6-v2` weights are already cached. The first run otherwise downloads them from Hugging Face.

### 4. Start the web app

In a second terminal, with `AI_SERVICE_URL=http://127.0.0.1:8000` in `.env`:

```bash
npm run dev
```

The Express API and the Vite dev server share one port, `http://localhost:3000` by default.

### Useful commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Express with Vite middleware (`tsx server.ts`) |
| `npm run build` | Builds the frontend and bundles the server to `dist/server.cjs` |
| `npm start` | Runs the bundled server (`node dist/server.cjs`) |
| `npm run lint` | Type-checks with `tsc --noEmit` |
| `npm run db:generate` | Regenerates the Prisma client |
| `npm run db:migrate` | Applies migrations |

### Tests

There is no `npm test` script. The TypeScript suites use Node's built-in test runner:

```bash
node --import tsx --test src/api/__tests__/*.test.ts   # frontend utilities and API client
node --import tsx --test server/tests/*.test.ts        # requires a generated Prisma client
```

The Python suites use pytest, for example `python -m pytest ai_service/nlp_engine/tests` (see each module's README for the others). Some Python tests load the real embedding model.

## Environment variables

Never commit real values. [`.env.example`](.env.example) is the template for local development.

### Web app and Express API (local `.env` and Vercel)

| Variable | Required | Purpose |
| --- | :---: | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string used at runtime (Neon pooled URL in production) |
| `DATABASE_URL_UNPOOLED` | For migrations | Direct connection string used by `prisma.config.ts` for `prisma migrate deploy` |
| `GEMINI_API_KEY` | Recommended | Enables Gemini generation; unset or the placeholder `MY_GEMINI_API_KEY` activates local fallbacks |
| `AI_SERVICE_URL` | Yes in production | Base URL of the FastAPI service, without a trailing slash. Defaults to `http://127.0.0.1:8000` outside production; never defaults in production |
| `AI_SERVICE_API_KEY` | Recommended | Shared secret sent as `X-API-Key`; must match the AI service's value |
| `AI_SERVICE_TIMEOUT_MS` | No | Express-to-FastAPI timeout in milliseconds (default `15000`) |
| `APP_URL` | Yes in production | Public base URL, used by the same-origin check |
| `PORT` | No | Local server port (default `3000`) |
| `NODE_ENV` | No | `development` or `production` |
| `ROLESPRING_MAX_PDF_BYTES` | No | Express-side PDF size limit in bytes (capped at 4 MB on Vercel) |

`VERCEL` and `VERCEL_URL` are set by the platform and read by the server; do not set them manually.

### Python AI service (local shell and Render)

| Variable | Default | Purpose |
| --- | --- | --- |
| `AI_SERVICE_API_KEY` | unset (protection off) | When set, protected routes require this key |
| `PORT` | `8000` | Port Uvicorn binds to |
| `ROLESPRING_DEFAULT_CAREER_MODEL` | `svm` | One of `svm`, `traditional`, `naive_bayes`, `bilstm` |
| `ROLESPRING_WARM_EMBEDDINGS` | `true` in code, `false` in the Docker image | Whether the embedding model loads at startup or on first NLP request |
| `ROLESPRING_MAX_PDF_BYTES` | `5242880` | Maximum accepted PDF size |
| `ROLESPRING_MAX_PDF_PAGES` | `25` | Maximum accepted page count |
| `ROLESPRING_JOBS_PATH` | `ai_service/data_pipeline/outputs/jobs_clean.jsonl` | Alternative job catalogue path |
| `ROLESPRING_ARTIFACTS_DIR` | `ai_service/career_models/artifacts` | Alternative model artefact directory |
| `HF_HUB_OFFLINE`, `TRANSFORMERS_OFFLINE` | `1` in the Docker image | Load Hugging Face models only from the local cache |
| `HF_HOME`, `SENTENCE_TRANSFORMERS_HOME` | set in the Docker image | Model cache locations baked into the image |

## Deployment

| Component | Host | Configuration in this repository |
| --- | --- | --- |
| React app and Express API | **Vercel** | `vercel.json`, `api/index.ts` |
| Python FastAPI AI service | **Render** | `ai_service/Dockerfile` |
| PostgreSQL | **Neon** | `prisma/`, `prisma.config.ts` |
| Generative AI | **Google Gemini** | `server/app.ts` |

Production endpoints: web app <https://rolespring-dusky.vercel.app/>, AI service <https://rolespring-ai.onrender.com>.

### 1. Neon (database)

1. Create a Neon project and copy both connection strings: the pooled (`-pooler`) one for `DATABASE_URL` and the direct one for `DATABASE_URL_UNPOOLED`.
2. Apply migrations from a trusted machine or CI before deploying code that needs a schema change:

   ```bash
   npx prisma generate
   npx prisma migrate deploy
   ```

   The Vercel build command does **not** run migrations. Never run `prisma migrate reset` or a forced `db push` against production.

### 2. Render (AI service)

The AI service ships as a Docker image defined in `ai_service/Dockerfile`; the build context is the **repository root**:

```bash
docker build -f ai_service/Dockerfile -t rolespring-ai .
```

What the image does, as defined in the Dockerfile:

- Uses `python:3.12-slim`, installs CPU-only PyTorch 2.4.1 first, then `ai_service/api/requirements.txt` and `en_core_web_sm`.
- Pre-downloads `all-MiniLM-L6-v2` at build time and sets `HF_HUB_OFFLINE=1` and `TRANSFORMERS_OFFLINE=1`, so the container makes no Hugging Face calls at runtime.
- Sets **`ROLESPRING_WARM_EMBEDDINGS=false`**, so the embedding model loads lazily on the first NLP request instead of during startup.
- Sets `ROLESPRING_DEFAULT_CAREER_MODEL=svm`, runs as a non-root user and exposes port 8000.
- Starts with `uvicorn ai_service.api.main:app --host 0.0.0.0 --port ${PORT:-8000}` and defines a `/health` container health check.

Configure these on the Render service:

| Setting | Value |
| --- | --- |
| `AI_SERVICE_API_KEY` | A long random secret, identical to the value set on Vercel |
| Health check path | `/health` |
| Optional overrides | `ROLESPRING_DEFAULT_CAREER_MODEL`, `ROLESPRING_MAX_PDF_BYTES`, `ROLESPRING_MAX_PDF_PAGES` |

Operational notes:

- The repository contains no Render blueprint (`render.yaml`), so Render dashboard settings are not version-controlled.
- Because warm-up is disabled, the first NLP-dependent request after a cold start can be slow. If it exceeds `AI_SERVICE_TIMEOUT_MS` (15 s by default), Express returns `AI_SERVICE_TIMEOUT` (504); retrying once the service is warm succeeds. Raise the timeout or set `ROLESPRING_WARM_EMBEDDINGS=true` if this matters for your plan.
- The repository's own estimate is roughly 700 MB to 1.2 GB of RAM for the service (PyTorch, MiniLM, spaCy, scikit-learn and the catalogue). Instance types with 512 MB risk out-of-memory failures.
- `/health` is intentionally public; every other route requires the shared secret when it is configured.

### 3. Vercel (frontend and Express API)

1. Import the repository. `vercel.json` sets the build command to `prisma generate && vite build`, the output directory to `dist`, routes `/api/*` to the serverless handler and everything else to `index.html`.
2. Add environment variables for Production (and Preview if used): `DATABASE_URL`, `GEMINI_API_KEY`, `AI_SERVICE_URL` (the Render URL, no trailing slash), `AI_SERVICE_API_KEY` and `APP_URL` (the public Vercel URL).
3. Redeploy after changing environment variables.

### 4. Post-deployment smoke tests

```bash
# Public health endpoints
curl -fsS https://rolespring-ai.onrender.com/health
curl -fsS https://rolespring-dusky.vercel.app/api/ai/health

# Protected routes must reject unauthenticated access (expect 401)
curl -i https://rolespring-dusky.vercel.app/api/profile
curl -i https://rolespring-dusky.vercel.app/api/jobs
```

Then open the app and walk through: register, refresh (session persists), edit profile, generate a roadmap, analyse a resume (paste and PDF), run a mock interview, log out, log in again and confirm saved data returns.

### Note on legacy documentation

`DEPLOYMENT.md`, `ai_service/RAILWAY_DEPLOYMENT.md`, the Railway comments in `.env.example` and the header comment of `ai_service/Dockerfile` were written when Railway was the intended host for the AI service. **Railway is not the current host.** Treat those references as historical. Where they differ from this README, for example by suggesting `ROLESPRING_WARM_EMBEDDINGS=true`, the Dockerfile's `ENV` values (which set `ROLESPRING_WARM_EMBEDDINGS=false`) and this document describe the current setup. The Dockerfile's comment about "eager startup warmup" is also stale: the value it sets disables warm-up.

A `Procfile` and `.ebextensions/` also exist for a plain Node host (AWS Elastic Beanstalk style). They are not part of the production deployment described here.

## Technical evaluation

This section reports what the repository's own evaluation artefacts show, with their limitations. It describes the career-category classifier, one component of the system. It is not a measure of overall product quality.

### Dataset

- **Source:** 906 job postings in `ai_service/data_pipeline/outputs/jobs_clean.jsonl`, all with source `linkedin`, cleaned from a scraped file of 2 500 raw records by the pipeline in `ai_service/data_pipeline/`. Category labels come from keyword rules in `pipeline_config.json`, not from human annotation.
- **Class distribution:**

| Category | Records |
| --- | ---: |
| `software_engineer` | 644 |
| `finance_associate` | 103 |
| `product_manager` | 76 |
| `ai_ml_engineer` | 55 |
| `data_analyst` | 23 |
| `consultant` | 5 |
| `ux_ui_designer` | 0 |

- **Split:** 679 training and 227 held-out test records (seed 42); the BiLSTM uses a further internal split of 509 training and 170 validation records.

### Model comparison (227-record test split)

| Model | Accuracy | Macro F1 | Weighted F1 |
| --- | ---: | ---: | ---: |
| TF-IDF + Linear SVM (default) | 0.978 | 0.790 | 0.975 |
| TF-IDF + Logistic Regression | 0.965 | 0.770 | 0.963 |
| BiLSTM | 0.947 | 0.722 | 0.943 |
| TF-IDF + Multinomial Naive Bayes | 0.934 | 0.644 | 0.925 |

### Default model (SVM), per category

| Category | Precision | Recall | F1 | Test support |
| --- | ---: | ---: | ---: | ---: |
| `software_engineer` | 0.98 | 1.00 | 0.99 | 161 |
| `finance_associate` | 0.93 | 1.00 | 0.96 | 26 |
| `product_manager` | 1.00 | 1.00 | 1.00 | 19 |
| `ai_ml_engineer` | 1.00 | 0.79 | 0.88 | 14 |
| `data_analyst` | 1.00 | 0.83 | 0.91 | 6 |
| `consultant` | 0.00 | 0.00 | 0.00 | 1 |

### Limitations

1. **Class imbalance inflates accuracy.** About 71% of records are `software_engineer`, so overall accuracy is dominated by that class. Macro F1 (0.79) is the more informative summary, and the per-category rows show that small classes are far less reliable.
2. **Tiny classes.** The test split has 1 `consultant` and 6 `data_analyst` examples; the SVM scores 0 on the single consultant example. Figures for these classes are too noisy to conclude anything.
3. **`ux_ui_designer` is untrainable.** The category exists in the taxonomy but has no training records. The service's own `/health` output warns that it cannot be predicted reliably and that scores are uncalibrated.
4. **Selection on the test set.** All four models were compared on the same held-out split to choose the winner, so the table is a comparative benchmark, not an independent estimate of generalisation. This is stated in the repository's `comparison.json`.
5. **Weak labels.** Categories are assigned by regular-expression rules over job text, so the classifier may partly learn those rules rather than independent signals.
6. **Narrow, unrepresentative data.** Postings were scraped from LinkedIn on two days (30 April and 1 May 2026), with roughly 89% of raw locations in Indian cities, according to the pipeline notes. Results should not be assumed to transfer to other regions or sources.
7. **Small skill taxonomy.** The shared taxonomy contains 16 canonical skills (for example Python, JavaScript, SQL, React, communication). Skills outside it are reported as unmapped, so skill matching and job ranking only reflect those 16.
8. **Job `required_skills` are inferred.** For catalogue jobs they come from mention matching against the taxonomy, not from labelled requirements.
9. **Semantic extraction precision.** The NLP engine's 21-row labelled review of semantic matches found 17 correct (about 81% precision), a very small sample.
10. **Skill matching is not proficiency.** Extraction confidence and similarity scores are never interpreted as how well a candidate knows a skill.

### Data provenance notice

The data pipeline documentation states that the scraped LinkedIn data came **without usage terms and that scraping or redistribution permission is not verified**, and it advises confirming permission before publishing the dataset outside the project. The curated catalogue is committed to this repository, so the maintainers should confirm the right to redistribute it, or replace or remove it, before relying on the repository being public.

## Demo account

A dedicated demo account containing no real personal data will be published here.

| Field | Value |
| --- | --- |
| URL | <https://rolespring-dusky.vercel.app/> |
| Email | _to be announced_ |
| Password | _to be announced_ |

Until then, you can create your own account with the registration form (full name, target role, email and password).

## Roadmap

Everything under "Implemented" is described above. The items below are **proposed and not implemented**; they follow from the limitations documented in this README and in the repository's notes, and are not commitments.

| Area | Proposed direction | Motivation |
| --- | --- | --- |
| Skill coverage | Grow the skill taxonomy well beyond 16 skills | Matching and ranking only recognise taxonomy skills |
| Data | Collect labelled data for `ux_ui_designer`, `consultant` and `data_analyst`; confirm data licensing | Classes with 0 to 23 examples are unreliable |
| Resume input | OCR support for scanned PDFs | Extraction currently handles text-based PDFs only |
| Interview prep | More roles and questions; dynamic follow-up questions | Presets exist for three roles only |
| Resilience | Shared (persistent) rate limiting across serverless instances | Counters are per-process today |
| AI service footprint | A lighter inference path without PyTorch and sentence-transformers | The repo estimates 0.7 to 1.2 GB RAM for the service |
| Security hardening | Security-header middleware (for example Helmet) on the Express app | No security-header middleware is configured today |
| Quality | Continuous integration running the Node and Python test suites; an `npm test` script | Tests exist but are run manually |
| Sign-in options | Password recovery by email; Google, Apple and GitHub sign-in | The sign-in screen shows these controls, but they are not implemented |
| Demo access | Publish a dedicated demo account | See [Demo account](#demo-account) |

## Contributing

Contributions are welcome in principle. Because the project has no licence yet (see below), please open an issue to discuss a change before investing significant effort.

1. Fork the repository and create a topic branch.
2. Set up your environment as described in [Getting started](#getting-started).
3. Keep changes focused; include or update tests where a suite already covers the area.
4. Before opening a pull request, run `npm run lint` and the relevant test suites listed under [Tests](#tests).
5. Open a pull request describing what changed and why.

Please do not commit `.env` files, API keys, database URLs, session tokens or any real user data. If you find a security issue, report it privately to the maintainers rather than in a public issue.

## License

**This repository does not currently contain a `LICENSE` file.** No open-source licence has been granted, so do not assume you may copy, modify or redistribute the code. A licence will be added when the maintainers choose one, and this section will be updated then.

The job dataset has its own provenance caveat; see the [data provenance notice](#data-provenance-notice).

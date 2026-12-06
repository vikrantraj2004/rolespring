# RoleSpring

**An AI-Powered Career Intelligence, Skill Matching and Personalized Roadmap Platform**

RoleSpring helps students and job seekers make informed career decisions through AI-powered resume analysis, skill assessment, job matching, career prediction, and personalized career guidance.

## Key Features

- **Resume Analyzer:** Analyze resumes and identify strengths and areas for improvement.
- **Career Roadmap:** Generate personalized learning paths for career goals.
- **Mock Interview:** Practice interview questions and receive AI-powered feedback.
- **Job Explorer:** Explore opportunities and evaluate candidate-job compatibility.
- **Skill Gap Analysis:** Identify missing skills and areas for professional development.
- **AI/ML Career Intelligence:** Integrate NLP, machine learning, and deep learning for career-related insights.

## Technology Stack

- Frontend: React, TypeScript, Vite, Tailwind CSS
- Backend: Node.js, Express
- AI: Google Gemini API
- AI/ML development: Python, NLP, Machine Learning, Deep Learning

## Getting Started

### Prerequisites
- Node.js 20 or later
- Gemini API key

### Installation

```bash
npm install
```

Configure your Gemini API key in your local environment.

### Run locally

Start the Python AI service first, then the Express + Vite server.

#### 1. Start the Python FastAPI AI service (`.venv-ai`)

```powershell
# From the repository root (if running offline with cached MiniLM weights, also set $env:HF_HUB_OFFLINE = "1")
.\.venv-ai\Scripts\uvicorn.exe ai_service.api.main:app --host 127.0.0.1 --port 8000
```

Wait until `/health` (`http://127.0.0.1:8000/health`) reports `"status": "ok"` (initial embedding warmup takes ~10–15 seconds).

#### 2. Start the Express backend & Vite dev server

Ensure `AI_SERVICE_URL=http://127.0.0.1:8000` is set in `.env` (see `.env.example`), then run:

```bash
npm run dev
```

### Environment Variables

- `GEMINI_API_KEY`: Google Gemini API key used by `/api/ai/roadmap`, `/api/ai/resume-analyze`, and `/api/ai/interview`.
- `AI_SERVICE_URL`: Base URL of the Python FastAPI service (default: `http://127.0.0.1:8000`).
- `AI_SERVICE_TIMEOUT_MS`: Optional Express-to-FastAPI request timeout in milliseconds (default: `15000`).
- `PORT`: Express server port (default: `3000`).
- `NODE_ENV`: `development` or `production`.

### Express API Endpoints

#### Existing Gemini Endpoints (preserved independently)
- `POST /api/ai/roadmap`
- `POST /api/ai/resume-analyze`
- `POST /api/ai/interview`

#### Python AI Service Proxy Endpoints
| Express Route | FastAPI Target | Purpose |
| --- | --- | --- |
| `GET /api/ai/health` | `GET /health` | NLP, SVM career model, and job catalogue readiness |
| `POST /api/ai/nlp/extract-skills` | `POST /nlp/extract-skills` | Extract & normalize skills (`nlp_input` → `nlp_output`) |
| `POST /api/ai/nlp/normalize-skills` | `POST /nlp/normalize-skills` | Normalize UI display skills and separate unmapped terms |
| `POST /api/ai/nlp/match-skills` | `POST /nlp/match-skills` | Match candidate skills vs required skills (`skill_match_output`) |
| `POST /api/ai/career/predict` | `POST /career/predict` | Predict career categories via `svm` (`prediction_output`) |
| `GET /api/jobs` | `GET /jobs` | Query paginated curated jobs from `jobs_clean.jsonl` |
| `POST /api/jobs/match` | `POST /jobs/match` | Rank curated jobs from resume text and/or candidate skills |

### Troubleshooting Express ↔ FastAPI Connection

- **HTTP `503` (`AI_SERVICE_UNAVAILABLE`):** FastAPI is not running or `AI_SERVICE_URL` points to the wrong host/port. Start `.venv-ai\Scripts\uvicorn.exe ai_service.api.main:app --host 127.0.0.1 --port 8000` before calling proxy routes. Existing Gemini routes continue working even when FastAPI is offline.
- **HTTP `504` (`AI_SERVICE_TIMEOUT`):** FastAPI was still warming up `all-MiniLM-L6-v2` or an offline machine hit HuggingFace Hub retry delays. Wait for FastAPI startup to finish, or set `HF_HUB_OFFLINE=1` when weights are already cached locally (or increase `AI_SERVICE_TIMEOUT_MS`).
- **HTTP `422` (`AI_VALIDATION_ERROR`):** Request payload violated `ai_service/shared/*.schema.json` constraints (check `details.schema` and `details.location` in the JSON response).

## Project Structure

- `src/` – Frontend application
- `server/` – Express server-side FastAPI client, proxy routes, and tests
- `ai_service/` – AI/ML modules, FastAPI service (`ai_service/api/`), and shared contracts
- `server.ts` – Backend application
- `.ebextensions/` – AWS Elastic Beanstalk configuration

## Deployment

Refer to [DEPLOYMENT.md](DEPLOYMENT.md) for deployment instructions.

## Security

Never commit real API keys, credentials, or environment files. Use environment variables for sensitive configuration.
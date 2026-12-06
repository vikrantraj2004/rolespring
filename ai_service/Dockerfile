# RoleSpring Python AI Service — Production Container for Railway
# Build from repository root with:
#   docker build -f ai_service/Dockerfile -t rolespring-ai .

FROM python:3.12-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    HF_HOME=/app/.cache/huggingface \
    SENTENCE_TRANSFORMERS_HOME=/app/.cache/sentence_transformers

# Minimal runtime system dependency for OpenMP/PyTorch + TLS certificates
RUN apt-get update \
    && apt-get install -y --no-install-recommends libgomp1 ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY ai_service/api/requirements.txt /app/ai_service/api/requirements.txt

# Install CPU-only PyTorch wheel first with --no-deps (avoids ~2.5 GB CUDA libraries on Linux x86_64),
# then let requirements.txt resolve PyTorch's pure-Python transitive dependencies and remaining packages.
RUN python -m pip install --upgrade pip \
    && python -m pip install --no-deps --index-url https://download.pytorch.org/whl/cpu torch==2.4.1 \
    && python -m pip install -r /app/ai_service/api/requirements.txt \
    && python -m spacy download en_core_web_sm

# Pre-download and cache all-MiniLM-L6-v2 during image build so runtime stays offline/fast.
RUN mkdir -p /app/.cache/huggingface /app/.cache/sentence_transformers \
    && python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('sentence-transformers/all-MiniLM-L6-v2')"

# Copy AI service code, shared schemas/taxonomy, pre-trained artifacts, and job catalogue.
COPY ai_service /app/ai_service

# Enforce offline Hugging Face model loading and eager startup warmup after build-time caching.
ENV HF_HUB_OFFLINE=1 \
    TRANSFORMERS_OFFLINE=1 \
    ROLESPRING_WARM_EMBEDDINGS=false \
    ROLESPRING_DEFAULT_CAREER_MODEL=svm \
    PORT=8000

RUN useradd --create-home --shell /bin/bash appuser \
    && chown -R appuser:appuser /app

USER appuser

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
    CMD python -c "import os, urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.getenv(\"PORT\", \"8000\")}/health', timeout=5)" || exit 1

CMD ["sh", "-c", "exec uvicorn ai_service.api.main:app --host 0.0.0.0 --port ${PORT:-8000}"]

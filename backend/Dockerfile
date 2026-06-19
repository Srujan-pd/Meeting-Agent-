FROM python:3.11-slim

# System deps:
#   ffmpeg    — required by Whisper to decode audio files
#   gcc       — needed to compile asyncpg C extension
#   libpq-dev — PostgreSQL client headers for asyncpg
RUN apt-get update && apt-get install -y \
    ffmpeg \
    gcc \
    libpq-dev \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install Python packages first (layer cache — only rebuilds if requirements change)
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Pre-download Whisper base model into the image
# This means startup is fast — no downloading at runtime
RUN python -c "import whisper; whisper.load_model('base')"

# Copy application code
COPY app/ ./app/

# Cloud Run injects PORT automatically (default 8080)
ENV PORT=8080
ENV DATA_DIR=/tmp/meeting-data

EXPOSE 8080

CMD uvicorn app.main:app --host 0.0.0.0 --port $PORT

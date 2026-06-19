#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
# deploy.sh  —  Deploy Meeting Notes Agent to Google Cloud Run
#
# Usage:
#   chmod +x deploy.sh
#   ./deploy.sh
#
# What it does:
#   1. Prompts for your Project ID, region, and Supabase DATABASE_URL
#   2. Enables required Google Cloud APIs
#   3. Creates Artifact Registry repo
#   4. Stores DATABASE_URL in Secret Manager
#   5. Builds and deploys backend to Cloud Run
#   6. Builds and deploys frontend to Cloud Run (with backend URL baked in)
# ─────────────────────────────────────────────────────────────────────────────

set -e  # Exit on any error

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No colour

echo ""
echo -e "${BLUE}╔══════════════════════════════════════════════════════╗${NC}"
echo -e "${BLUE}║     Meeting Notes Agent — Cloud Run Deployment       ║${NC}"
echo -e "${BLUE}╚══════════════════════════════════════════════════════╝${NC}"
echo ""

# ── Collect inputs ────────────────────────────────────────────────────────────

read -p "Enter your Google Cloud Project ID: " PROJECT_ID
if [ -z "$PROJECT_ID" ]; then
  echo -e "${RED}Project ID cannot be empty${NC}"; exit 1
fi

read -p "Enter region [us-central1]: " REGION
REGION=${REGION:-us-central1}

read -p "Enter your Supabase DATABASE_URL: " DATABASE_URL
if [ -z "$DATABASE_URL" ]; then
  echo -e "${RED}DATABASE_URL cannot be empty${NC}"; exit 1
fi

echo ""
echo -e "${YELLOW}── Summary ──────────────────────────────────────────────${NC}"
echo "  Project ID : $PROJECT_ID"
echo "  Region     : $REGION"
echo "  DB URL     : ${DATABASE_URL:0:40}..."
echo ""
read -p "Looks good? Press Enter to continue (Ctrl+C to cancel)..."

# ── Configure gcloud ──────────────────────────────────────────────────────────

echo ""
echo -e "${BLUE}→ Setting gcloud project...${NC}"
gcloud config set project "$PROJECT_ID"

# ── Enable APIs ───────────────────────────────────────────────────────────────

echo -e "${BLUE}→ Enabling Google Cloud APIs (this takes ~1 min)...${NC}"
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com

# ── Artifact Registry ─────────────────────────────────────────────────────────

echo -e "${BLUE}→ Creating Artifact Registry repository...${NC}"
gcloud artifacts repositories create meeting-notes \
  --repository-format=docker \
  --location="$REGION" \
  --description="Meeting Notes Agent Docker images" 2>/dev/null || \
  echo "  (repository already exists, continuing)"

# ── Secret Manager ────────────────────────────────────────────────────────────

echo -e "${BLUE}→ Storing DATABASE_URL in Secret Manager...${NC}"
echo -n "$DATABASE_URL" | gcloud secrets create DATABASE_URL \
  --data-file=- 2>/dev/null || \
  echo -n "$DATABASE_URL" | gcloud secrets versions add DATABASE_URL --data-file=-

# Grant Cloud Run access to the secret
PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format="value(projectNumber)")
echo -e "${BLUE}→ Granting Cloud Run permission to read secret...${NC}"
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:${PROJECT_NUMBER}-compute@developer.gserviceaccount.com" \
  --role="roles/secretmanager.secretAccessor" \
  --quiet

# ── Build & deploy backend ────────────────────────────────────────────────────

BACKEND_IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/meeting-notes/backend:latest"

echo ""
echo -e "${BLUE}→ Building backend Docker image via Cloud Build...${NC}"
echo "  (This takes 5-8 minutes the first time — Whisper model is downloaded)"
cd backend
gcloud builds submit --tag "$BACKEND_IMAGE" .
cd ..

echo -e "${BLUE}→ Deploying backend to Cloud Run...${NC}"
gcloud run deploy meeting-notes-backend \
  --image "$BACKEND_IMAGE" \
  --platform managed \
  --region "$REGION" \
  --allow-unauthenticated \
  --memory 2Gi \
  --cpu 2 \
  --timeout 300 \
  --set-secrets="DATABASE_URL=DATABASE_URL:latest" \
  --set-env-vars="WHISPER_MODEL=base,DATA_DIR=/tmp/meeting-data"

BACKEND_URL=$(gcloud run services describe meeting-notes-backend \
  --platform managed --region "$REGION" \
  --format="value(status.url)")

echo -e "${GREEN}  ✓ Backend deployed: $BACKEND_URL${NC}"

# ── Update backend CORS with frontend URL (we'll set after frontend deploy) ──
# Store for now, update after frontend is known

# ── Build & deploy frontend ───────────────────────────────────────────────────

FRONTEND_IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/meeting-notes/frontend:latest"

echo ""
echo -e "${BLUE}→ Building frontend Docker image (baking in backend URL)...${NC}"
cd frontend
gcloud builds submit \
  --tag "$FRONTEND_IMAGE" \
  --build-arg "VITE_API_URL=${BACKEND_URL}" \
  .
cd ..

echo -e "${BLUE}→ Deploying frontend to Cloud Run...${NC}"
gcloud run deploy meeting-notes-frontend \
  --image "$FRONTEND_IMAGE" \
  --platform managed \
  --region "$REGION" \
  --allow-unauthenticated \
  --memory 256Mi \
  --cpu 1

FRONTEND_URL=$(gcloud run services describe meeting-notes-frontend \
  --platform managed --region "$REGION" \
  --format="value(status.url)")

echo -e "${GREEN}  ✓ Frontend deployed: $FRONTEND_URL${NC}"

# ── Update backend CORS with real frontend URL ────────────────────────────────

echo ""
echo -e "${BLUE}→ Updating backend CORS to allow frontend URL...${NC}"
gcloud run services update meeting-notes-backend \
  --region "$REGION" \
  --update-env-vars "FRONTEND_URL=${FRONTEND_URL}"

# ── Done ──────────────────────────────────────────────────────────────────────

echo ""
echo -e "${GREEN}╔══════════════════════════════════════════════════════╗${NC}"
echo -e "${GREEN}║  Deployment complete!                                ║${NC}"
echo -e "${GREEN}╠══════════════════════════════════════════════════════╣${NC}"
echo -e "${GREEN}║                                                      ║${NC}"
echo -e "${GREEN}║  App URL  : ${FRONTEND_URL}${NC}"
echo -e "${GREEN}║  API URL  : ${BACKEND_URL}${NC}"
echo -e "${GREEN}║  API Docs : ${BACKEND_URL}/docs${NC}"
echo -e "${GREEN}║                                                      ║${NC}"
echo -e "${GREEN}║  Test:  curl ${BACKEND_URL}/healthz${NC}"
echo -e "${GREEN}╚══════════════════════════════════════════════════════╝${NC}"
echo ""

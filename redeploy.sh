#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
# redeploy.sh  —  Rebuild and redeploy after code changes
#
# Usage:
#   ./redeploy.sh backend       # redeploy only backend
#   ./redeploy.sh frontend      # redeploy only frontend
#   ./redeploy.sh both          # redeploy both (default)
# ─────────────────────────────────────────────────────────────────────────────

set -e

# ── Read saved config ─────────────────────────────────────────────────────────
PROJECT_ID=$(gcloud config get-value project)
REGION=${REGION:-us-central1}

if [ -z "$PROJECT_ID" ]; then
  echo "No project set. Run: gcloud config set project YOUR_PROJECT_ID"
  exit 1
fi

TARGET=${1:-both}

BACKEND_IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/meeting-notes/backend:latest"
FRONTEND_IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/meeting-notes/frontend:latest"

# ── Redeploy backend ──────────────────────────────────────────────────────────
if [ "$TARGET" = "backend" ] || [ "$TARGET" = "both" ]; then
  echo "→ Rebuilding backend..."
  cd backend
  gcloud builds submit --tag "$BACKEND_IMAGE" .
  cd ..

  echo "→ Redeploying backend..."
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

  echo "✓ Backend redeployed"
fi

# ── Redeploy frontend ─────────────────────────────────────────────────────────
if [ "$TARGET" = "frontend" ] || [ "$TARGET" = "both" ]; then
  BACKEND_URL=$(gcloud run services describe meeting-notes-backend \
    --platform managed --region "$REGION" \
    --format="value(status.url)")

  echo "→ Rebuilding frontend (backend URL: $BACKEND_URL)..."
  cd frontend
  gcloud builds submit \
    --tag "$FRONTEND_IMAGE" \
    --build-arg "VITE_API_URL=${BACKEND_URL}" \
    .
  cd ..

  echo "→ Redeploying frontend..."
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

  echo "✓ Frontend redeployed: $FRONTEND_URL"
fi

# Meeting Notes Agent — Supabase + Cloud Run

Multilingual AI meeting notes. Records live meetings or transcribes uploaded audio in 99+ languages. All data stored in **Supabase PostgreSQL**.

---

## Project structure

```
meeting-notes-agent/
├── backend/
│   ├── app/
│   │   ├── main.py                  ← FastAPI + Whisper + asyncpg (PostgreSQL)
│   │   ├── integrations_config.py   ← Bot API key placeholders
│   │   └── __init__.py
│   ├── Dockerfile
│   ├── .dockerignore
│   ├── requirements.txt
│   └── .env                         ← Local dev config (never commit this)
├── frontend/
│   ├── src/
│   │   ├── App.tsx
│   │   ├── main.tsx
│   │   └── index.css
│   ├── Dockerfile
│   ├── .dockerignore
│   ├── nginx.conf
│   ├── vite.config.ts
│   ├── package.json
│   └── .env
├── supabase_schema.sql              ← Run this in Supabase SQL Editor
├── deploy.sh                        ← One-command Cloud Run deployment
├── redeploy.sh                      ← Redeploy after code changes
├── setup.sh                         ← Local dev setup
└── start.sh                         ← Local dev start
```

---

## What changed from the SQLite version

| | Before (SQLite) | Now (Supabase PostgreSQL) |
|---|---|---|
| Database driver | `aiosqlite` | `asyncpg` |
| SQL placeholders | `?` | `$1, $2, $3...` |
| Query method | `cursor = await db.execute(...)` | `row = await conn.fetchrow(...)` |
| Connection | New connection per request | Shared connection pool (2–10) |
| Data survives restarts | No | Yes — lives in Supabase |
| JSONB fields | Stored as JSON strings | Native JSONB (faster queries) |

---

## Part 1 — Supabase setup

### 1. Create a Supabase project

1. Go to [supabase.com](https://supabase.com) → **Start your project**
2. Sign in with GitHub
3. Click **New project**
   - Name: `meeting-notes-agent`
   - Database password: choose a strong one — **save it**
   - Region: pick the closest to your users
4. Wait ~2 minutes for the project to provision

### 2. Get your connection string

1. In your Supabase dashboard → **Settings** (gear icon)
2. Click **Database**
3. Scroll to **Connection string** → select the **URI** tab
4. Copy the string — it looks like:
   ```
   postgresql://postgres:[YOUR-PASSWORD]@db.xxxxxxxxxxxx.supabase.co:5432/postgres
   ```
5. Replace `[YOUR-PASSWORD]` with your actual password

### 3. Run the schema

1. In your Supabase project → **SQL Editor** → **New query**
2. Open `supabase_schema.sql` from this project
3. Paste the entire contents and click **Run**
4. You should see: `Schema created successfully ✓`

---

## Part 2 — Local development

### Prerequisites

- Python 3.10+
- Node.js 18+
- ffmpeg (`brew install ffmpeg` / `sudo apt install ffmpeg`)

### Setup

```bash
# Mac/Linux
chmod +x setup.sh start.sh deploy.sh redeploy.sh
./setup.sh
```

### Configure local environment

Edit `backend/.env`:

```env
DATABASE_URL=postgresql://postgres:[YOUR-PASSWORD]@db.xxxxxxxxxxxx.supabase.co:5432/postgres
WHISPER_MODEL=base
DATA_DIR=./meeting-data
FRONTEND_URL=http://localhost:5173
```

### Run locally

```bash
./start.sh
# Open: http://localhost:5173
```

---

## Part 3 — Cloud Run deployment

### Prerequisites

- Google Cloud account ([console.cloud.google.com](https://console.cloud.google.com))
  - New accounts get $300 free credits
- Google Cloud CLI installed:
  - Mac: `brew install --cask google-cloud-sdk`
  - Linux: `curl https://sdk.cloud.google.com | bash && exec -l $SHELL`
  - Windows: download from [cloud.google.com/sdk/docs/install](https://cloud.google.com/sdk/docs/install)

### Login to gcloud

```bash
gcloud init
gcloud auth login
```

### Deploy everything in one command

```bash
./deploy.sh
```

The script will ask you for:
- Your **Google Cloud Project ID** (from console.cloud.google.com)
- Your preferred **region** (e.g. `us-central1`)
- Your **Supabase DATABASE_URL**

Then it automatically:
1. Enables all required Google Cloud APIs
2. Creates Artifact Registry repository
3. Stores DATABASE_URL securely in Secret Manager
4. Builds backend image via Cloud Build (~5–8 min first time)
5. Deploys backend to Cloud Run
6. Builds frontend with the backend URL baked in
7. Deploys frontend to Cloud Run
8. Configures CORS

### After deployment

You'll see:
```
App URL  : https://meeting-notes-frontend-xxxx-uc.a.run.app
API URL  : https://meeting-notes-backend-xxxx-uc.a.run.app
API Docs : https://meeting-notes-backend-xxxx-uc.a.run.app/docs
```

Test it:
```bash
curl https://meeting-notes-backend-xxxx-uc.a.run.app/healthz
# {"status":"ok"}

curl https://meeting-notes-backend-xxxx-uc.a.run.app/api/meetings
# []
```

### Redeploy after code changes

```bash
./redeploy.sh backend    # only backend changed
./redeploy.sh frontend   # only frontend changed
./redeploy.sh both       # both changed
```

---

## Configuration

### Change Whisper model size

Edit the deploy command in `deploy.sh` or `redeploy.sh`:

```bash
--set-env-vars="WHISPER_MODEL=small,DATA_DIR=/tmp/meeting-data"
```

| Model | Speed | Accuracy | RAM needed |
|---|---|---|---|
| `tiny` | Very fast | Good | ~1 GB |
| `base` | Fast | Better | ~1 GB ← default |
| `small` | Medium | Very good | ~2 GB |
| `medium` | Slow | Excellent | ~5 GB |
| `large` | Very slow | Best | ~10 GB |

If you use `medium` or `large`, increase memory in the deploy command:
```bash
--memory 6Gi  # for medium
--memory 12Gi # for large
```

### View Cloud Run logs

```bash
# Backend logs
gcloud logging read \
  "resource.type=cloud_run_revision AND resource.labels.service_name=meeting-notes-backend" \
  --limit=50 \
  --format="table(timestamp,textPayload)"

# Frontend logs
gcloud logging read \
  "resource.type=cloud_run_revision AND resource.labels.service_name=meeting-notes-frontend" \
  --limit=20
```

### Update the DATABASE_URL secret

```bash
echo -n "postgresql://new-connection-string..." | \
  gcloud secrets versions add DATABASE_URL --data-file=-
```

---

## Add auto-join bot APIs (optional)

When you're ready for a bot that joins meetings automatically, add keys to `backend/.env` (local) or as Cloud Run environment variables:

```env
# Recall.ai — easiest, supports Zoom + Meet + Teams
RECALL_API_KEY=your_key_here

# Or Zoom
ZOOM_CLIENT_ID=...
ZOOM_CLIENT_SECRET=...

# Or Google Meet
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...

# Or Teams
TEAMS_APP_ID=...
TEAMS_APP_SECRET=...
TEAMS_TENANT_ID=...
```

- **Recall.ai** → https://www.recall.ai (recommended)
- **Zoom** → https://marketplace.zoom.us
- **Google Meet** → https://console.cloud.google.com
- **Teams** → https://portal.azure.com

---

## Supported languages (99+)

Whisper auto-detects: English, Hindi, Chinese, Spanish, French, German, Japanese, Korean, Arabic, Portuguese, Russian, Italian, Dutch, Turkish, Polish, Ukrainian, Vietnamese, Thai, Tamil, Telugu, Bengali, Marathi, Gujarati, Kannada, Malayalam, Punjabi, Urdu, Swahili, and 70+ more.

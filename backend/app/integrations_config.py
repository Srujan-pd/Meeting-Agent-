"""
Meeting Bot API Integration Configuration
==========================================
Set these as environment variables in your Cloud Run service
(or in backend/.env for local development) to enable auto-join bots.

Supported platforms:
  1. Recall.ai    — https://www.recall.ai         (recommended, works with all platforms)
  2. Zoom         — https://marketplace.zoom.us
  3. Google Meet  — https://console.cloud.google.com
  4. MS Teams     — https://portal.azure.com
"""

import os

# ── Recall.ai (easiest — handles Zoom, Meet & Teams automatically) ────────────
RECALL_API_KEY     = os.environ.get("RECALL_API_KEY", "")
RECALL_WEBHOOK_URL = os.environ.get("RECALL_WEBHOOK_URL", "")

# ── Zoom ──────────────────────────────────────────────────────────────────────
ZOOM_CLIENT_ID      = os.environ.get("ZOOM_CLIENT_ID", "")
ZOOM_CLIENT_SECRET  = os.environ.get("ZOOM_CLIENT_SECRET", "")
ZOOM_BOT_JID        = os.environ.get("ZOOM_BOT_JID", "")
ZOOM_WEBHOOK_SECRET = os.environ.get("ZOOM_WEBHOOK_SECRET", "")

# ── Google Meet ───────────────────────────────────────────────────────────────
GOOGLE_CLIENT_ID           = os.environ.get("GOOGLE_CLIENT_ID", "")
GOOGLE_CLIENT_SECRET       = os.environ.get("GOOGLE_CLIENT_SECRET", "")
GOOGLE_SERVICE_ACCOUNT_KEY = os.environ.get("GOOGLE_SERVICE_ACCOUNT_KEY", "")

# ── Microsoft Teams ───────────────────────────────────────────────────────────
TEAMS_APP_ID     = os.environ.get("TEAMS_APP_ID", "")
TEAMS_APP_SECRET = os.environ.get("TEAMS_APP_SECRET", "")
TEAMS_TENANT_ID  = os.environ.get("TEAMS_TENANT_ID", "")


def get_configured_integrations() -> list[str]:
    configured = []
    if RECALL_API_KEY:
        configured.append("recall_ai")
    if ZOOM_CLIENT_ID and ZOOM_CLIENT_SECRET:
        configured.append("zoom")
    if GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET:
        configured.append("google_meet")
    if TEAMS_APP_ID and TEAMS_APP_SECRET:
        configured.append("teams")
    return configured

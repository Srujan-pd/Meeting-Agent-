-- ─────────────────────────────────────────────────────────────────────────────
-- Meeting Notes Agent — Supabase Schema
--
-- How to run:
--   1. Go to your Supabase project → SQL Editor → New query
--   2. Paste this entire file
--   3. Click Run
-- ─────────────────────────────────────────────────────────────────────────────

-- Meetings table
CREATE TABLE IF NOT EXISTS meetings (
    id               TEXT        PRIMARY KEY,
    title            TEXT        NOT NULL,
    filename         TEXT        NOT NULL,
    filepath         TEXT        NOT NULL,
    status           TEXT        NOT NULL DEFAULT 'uploaded',
    language         TEXT,
    transcript       TEXT,
    summary          TEXT,
    key_points       JSONB,
    action_items     JSONB,
    decisions        JSONB,
    participants     JSONB,
    duration_seconds FLOAT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index for fast listing by date
CREATE INDEX IF NOT EXISTS idx_meetings_created_at
    ON meetings (created_at DESC);

-- Index for status filtering
CREATE INDEX IF NOT EXISTS idx_meetings_status
    ON meetings (status);

-- Auto-update updated_at on every row change
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS meetings_updated_at ON meetings;
CREATE TRIGGER meetings_updated_at
    BEFORE UPDATE ON meetings
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at();

-- Verify
SELECT 'Schema created successfully ✓' AS result;

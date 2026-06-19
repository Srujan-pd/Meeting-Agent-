import os
import uuid
import json
import asyncio
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

import asyncpg
import whisper
from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

# ─── App ───────────────────────────────────────────────────────────────────────

app = FastAPI(title="Meeting Notes Agent")

FRONTEND_URL = os.environ.get("FRONTEND_URL", "http://localhost:5173")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        FRONTEND_URL,
        "http://localhost:5173",
        "http://localhost:3000",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ─── Config ────────────────────────────────────────────────────────────────────

DATA_DIR   = Path(os.environ.get("DATA_DIR", "./meeting-data"))
UPLOAD_DIR = DATA_DIR / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

DATABASE_URL = os.environ.get("DATABASE_URL", "")

ALLOWED_EXTENSIONS = {".mp3", ".wav", ".mp4", ".webm", ".m4a", ".ogg", ".flac", ".wma", ".aac"}

# ─── Database pool ─────────────────────────────────────────────────────────────
# We use a connection pool so every request doesn't open a new connection.

_pool: Optional[asyncpg.Pool] = None


async def get_pool() -> asyncpg.Pool:
    global _pool
    if _pool is None:
        _pool = await asyncpg.create_pool(
            DATABASE_URL,
            min_size=2,
            max_size=10,
            command_timeout=60,
        )
    return _pool


# ─── Whisper model ─────────────────────────────────────────────────────────────

_whisper_model = None


def get_whisper_model():
    global _whisper_model
    if _whisper_model is None:
        model_size = os.environ.get("WHISPER_MODEL", "base")
        _whisper_model = whisper.load_model(model_size)
    return _whisper_model


# ─── Startup / shutdown ────────────────────────────────────────────────────────

@app.on_event("startup")
async def startup():
    # Connect to DB and create table if missing
    pool = await get_pool()
    async with pool.acquire() as conn:
        await conn.execute("""
            CREATE TABLE IF NOT EXISTS meetings (
                id               TEXT PRIMARY KEY,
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
            )
        """)
        await conn.execute("""
            CREATE INDEX IF NOT EXISTS idx_meetings_created
                ON meetings (created_at DESC)
        """)
    # Pre-load Whisper in background
    loop = asyncio.get_event_loop()
    loop.run_in_executor(None, get_whisper_model)


@app.on_event("shutdown")
async def shutdown():
    global _pool
    if _pool:
        await _pool.close()


# ─── Pydantic models ───────────────────────────────────────────────────────────

class MeetingResponse(BaseModel):
    id: str
    title: str
    filename: str
    status: str
    language: Optional[str] = None
    transcript: Optional[str] = None
    summary: Optional[str] = None
    key_points: Optional[list[str]] = None
    action_items: Optional[list[str]] = None
    decisions: Optional[list[str]] = None
    participants: Optional[list[str]] = None
    duration_seconds: Optional[float] = None
    created_at: str
    updated_at: str


class MeetingListItem(BaseModel):
    id: str
    title: str
    filename: str
    status: str
    language: Optional[str] = None
    duration_seconds: Optional[float] = None
    created_at: str


class UpdateTitleRequest(BaseModel):
    title: str


# ─── Row helper ────────────────────────────────────────────────────────────────
# asyncpg returns Record objects. JSONB fields come back as dicts/lists already
# (asyncpg decodes them), but we normalise everything to plain dicts for Pydantic.

def row_to_dict(row: asyncpg.Record) -> dict:
    data = dict(row)
    # Convert JSONB fields (asyncpg returns them as Python objects already)
    for field in ["key_points", "action_items", "decisions", "participants"]:
        val = data.get(field)
        if val is None:
            data[field] = None
        elif isinstance(val, str):
            # Shouldn't happen with asyncpg, but handle just in case
            try:
                data[field] = json.loads(val)
            except (json.JSONDecodeError, TypeError):
                data[field] = []
        elif isinstance(val, list):
            data[field] = val
        else:
            data[field] = None
    # Convert timestamps to ISO strings for Pydantic
    for ts_field in ["created_at", "updated_at"]:
        val = data.get(ts_field)
        if val is not None and not isinstance(val, str):
            data[ts_field] = val.isoformat()
    return data


# ─── Language map (99+ languages Whisper supports) ────────────────────────────

LANGUAGE_NAMES = {
    "en": "English",    "zh": "Chinese",    "de": "German",     "es": "Spanish",
    "ru": "Russian",    "ko": "Korean",     "fr": "French",     "ja": "Japanese",
    "pt": "Portuguese", "tr": "Turkish",    "pl": "Polish",     "ca": "Catalan",
    "nl": "Dutch",      "ar": "Arabic",     "sv": "Swedish",    "it": "Italian",
    "id": "Indonesian", "hi": "Hindi",      "fi": "Finnish",    "vi": "Vietnamese",
    "he": "Hebrew",     "uk": "Ukrainian",  "el": "Greek",      "ms": "Malay",
    "cs": "Czech",      "ro": "Romanian",   "da": "Danish",     "hu": "Hungarian",
    "ta": "Tamil",      "no": "Norwegian",  "th": "Thai",       "ur": "Urdu",
    "hr": "Croatian",   "bg": "Bulgarian",  "lt": "Lithuanian", "la": "Latin",
    "mi": "Maori",      "ml": "Malayalam",  "cy": "Welsh",      "sk": "Slovak",
    "te": "Telugu",     "fa": "Persian",    "lv": "Latvian",    "bn": "Bengali",
    "sr": "Serbian",    "az": "Azerbaijani","sl": "Slovenian",  "kn": "Kannada",
    "et": "Estonian",   "mk": "Macedonian", "br": "Breton",     "eu": "Basque",
    "is": "Icelandic",  "hy": "Armenian",   "ne": "Nepali",     "mn": "Mongolian",
    "bs": "Bosnian",    "kk": "Kazakh",     "sq": "Albanian",   "sw": "Swahili",
    "gl": "Galician",   "mr": "Marathi",    "pa": "Punjabi",    "si": "Sinhala",
    "km": "Khmer",      "sn": "Shona",      "yo": "Yoruba",     "so": "Somali",
    "af": "Afrikaans",  "oc": "Occitan",    "ka": "Georgian",   "be": "Belarusian",
    "tg": "Tajik",      "sd": "Sindhi",     "gu": "Gujarati",   "am": "Amharic",
    "yi": "Yiddish",    "lo": "Lao",        "uz": "Uzbek",      "fo": "Faroese",
    "ht": "Haitian Creole", "ps": "Pashto", "tk": "Turkmen",    "nn": "Nynorsk",
    "mt": "Maltese",    "sa": "Sanskrit",   "lb": "Luxembourgish","my": "Myanmar",
    "bo": "Tibetan",    "tl": "Tagalog",    "mg": "Malagasy",   "as": "Assamese",
    "tt": "Tatar",      "haw": "Hawaiian",  "ln": "Lingala",    "ha": "Hausa",
    "ba": "Bashkir",    "jw": "Javanese",   "su": "Sundanese",
}


# ─── NLP note generation (runs locally, no API needed) ────────────────────────

def generate_notes_from_transcript(transcript: str) -> dict:
    sentences = []
    for line in transcript.strip().split("\n"):
        line = line.strip()
        if line:
            parts = re.split(r'(?<=[.!?])\s+', line)
            sentences.extend([s.strip() for s in parts if s.strip()])

    # Summary: first ~500 chars
    summary_parts, char_count = [], 0
    for s in sentences:
        if char_count + len(s) > 500:
            break
        summary_parts.append(s)
        char_count += len(s)
    summary = " ".join(summary_parts) if summary_parts else transcript[:500]

    # Action items
    action_keywords = [
        "need to", "should", "must", "will", "going to", "have to",
        "action item", "todo", "to do", "follow up", "follow-up",
        "assign", "responsible", "deadline", "by next", "complete",
        "deliver", "submit", "prepare", "schedule", "plan to",
        "make sure", "ensure", "take care", "handle", "address",
    ]
    action_items = []
    for s in sentences:
        lower_s = s.lower()
        if any(kw in lower_s for kw in action_keywords):
            clean = s.strip().rstrip(".")
            if clean and clean not in action_items and len(clean) > 10:
                action_items.append(clean)

    # Decisions
    decision_keywords = [
        "decided", "decision", "agreed", "will go with", "chosen",
        "approved", "confirmed", "settled", "concluded", "resolved",
        "consensus", "vote", "finalized", "selected", "picked",
    ]
    decisions = []
    for s in sentences:
        lower_s = s.lower()
        if any(kw in lower_s for kw in decision_keywords):
            clean = s.strip().rstrip(".")
            if clean and clean not in decisions and len(clean) > 10:
                decisions.append(clean)

    # Key points
    key_keywords = [
        "important", "key", "main", "critical", "significant",
        "highlight", "note", "point", "update", "progress",
        "issue", "problem", "challenge", "opportunity", "goal",
        "objective", "milestone", "result", "outcome", "finding",
    ]
    key_points = []
    already_captured = set(action_items + decisions)
    for s in sentences:
        lower_s = s.lower()
        if any(kw in lower_s for kw in key_keywords):
            clean = s.strip().rstrip(".")
            if clean and clean not in already_captured and clean not in key_points and len(clean) > 10:
                key_points.append(clean)
    if not key_points and len(sentences) > 2:
        for s in sorted(sentences, key=len, reverse=True)[:5]:
            clean = s.strip().rstrip(".")
            if clean and clean not in already_captured and len(clean) > 15:
                key_points.append(clean)

    # Participants (capitalised name heuristic)
    name_pattern = re.compile(r'\b([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)\b')
    common_words = {
        "The", "This", "That", "These", "Those", "What", "When", "Where",
        "How", "Why", "Who", "Which", "There", "Here", "Also", "Just",
        "Well", "Yes", "Yeah", "Okay", "Sure", "Right", "Good", "Great",
        "Thank", "Thanks", "Hello", "Please", "Sorry", "Actually",
        "Basically", "Really", "Very", "Maybe", "Probably", "Definitely",
    }
    participants = set()
    for s in sentences:
        for m in name_pattern.findall(s):
            if m not in common_words and len(m) > 2:
                participants.add(m)

    return {
        "summary":      summary,
        "key_points":   key_points[:10],
        "action_items": action_items[:10],
        "decisions":    decisions[:10],
        "participants": list(participants)[:10],
    }


# ─── Health ────────────────────────────────────────────────────────────────────

@app.get("/healthz")
async def healthz():
    return {"status": "ok"}


# ─── Upload ────────────────────────────────────────────────────────────────────

@app.post("/api/upload", response_model=MeetingResponse)
async def upload_meeting(file: UploadFile = File(...), title: Optional[str] = None):
    if not file.filename:
        raise HTTPException(status_code=400, detail="No file provided")

    ext = Path(file.filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type: {ext}. Allowed: {', '.join(ALLOWED_EXTENSIONS)}"
        )

    meeting_id   = str(uuid.uuid4())
    safe_name    = f"{meeting_id}{ext}"
    filepath     = UPLOAD_DIR / safe_name

    content = await file.read()
    with open(filepath, "wb") as f:
        f.write(content)

    meeting_title = title or Path(file.filename).stem.replace("_", " ").replace("-", " ").title()
    now           = datetime.now(timezone.utc)

    pool = await get_pool()
    async with pool.acquire() as conn:
        await conn.execute(
            """
            INSERT INTO meetings
                (id, title, filename, filepath, status, created_at, updated_at)
            VALUES ($1, $2, $3, $4, 'uploaded', $5, $5)
            """,
            meeting_id, meeting_title, file.filename, str(filepath), now,
        )
        row = await conn.fetchrow("SELECT * FROM meetings WHERE id = $1", meeting_id)

    return MeetingResponse(**row_to_dict(row))


# ─── Transcribe ────────────────────────────────────────────────────────────────

@app.post("/api/meetings/{meeting_id}/transcribe", response_model=MeetingResponse)
async def transcribe_meeting(meeting_id: str):
    pool = await get_pool()

    async with pool.acquire() as conn:
        row = await conn.fetchrow("SELECT * FROM meetings WHERE id = $1", meeting_id)
        if not row:
            raise HTTPException(status_code=404, detail="Meeting not found")

        meeting  = dict(row)
        filepath = meeting["filepath"]

        if not Path(filepath).exists():
            raise HTTPException(status_code=404, detail="Audio file not found on disk")

        now = datetime.now(timezone.utc)
        await conn.execute(
            "UPDATE meetings SET status = 'transcribing', updated_at = $1 WHERE id = $2",
            now, meeting_id,
        )

    try:
        loop  = asyncio.get_event_loop()
        model = get_whisper_model()
        result = await loop.run_in_executor(
            None, lambda: model.transcribe(filepath, verbose=False)
        )

        transcript    = result["text"].strip()
        language_code = result.get("language", "unknown")
        language      = LANGUAGE_NAMES.get(language_code, language_code)
        duration      = 0.0
        if result.get("segments"):
            duration = result["segments"][-1].get("end", 0.0)

        now = datetime.now(timezone.utc)
        async with pool.acquire() as conn:
            await conn.execute(
                """
                UPDATE meetings
                SET transcript = $1, language = $2, duration_seconds = $3,
                    status = 'transcribed', updated_at = $4
                WHERE id = $5
                """,
                transcript, language, duration, now, meeting_id,
            )
            row = await conn.fetchrow("SELECT * FROM meetings WHERE id = $1", meeting_id)

        return MeetingResponse(**row_to_dict(row))

    except Exception as e:
        async with pool.acquire() as conn:
            await conn.execute(
                "UPDATE meetings SET status = 'error', updated_at = $1 WHERE id = $2",
                datetime.now(timezone.utc), meeting_id,
            )
        raise HTTPException(status_code=500, detail=f"Transcription failed: {str(e)}")


# ─── Generate notes ────────────────────────────────────────────────────────────

@app.post("/api/meetings/{meeting_id}/generate-notes", response_model=MeetingResponse)
async def generate_notes(meeting_id: str):
    pool = await get_pool()

    async with pool.acquire() as conn:
        row = await conn.fetchrow("SELECT * FROM meetings WHERE id = $1", meeting_id)
        if not row:
            raise HTTPException(status_code=404, detail="Meeting not found")

        meeting = dict(row)
        if not meeting.get("transcript"):
            raise HTTPException(status_code=400, detail="Meeting has not been transcribed yet")

        now = datetime.now(timezone.utc)
        await conn.execute(
            "UPDATE meetings SET status = 'generating_notes', updated_at = $1 WHERE id = $2",
            now, meeting_id,
        )

    try:
        loop  = asyncio.get_event_loop()
        notes = await loop.run_in_executor(
            None, generate_notes_from_transcript, meeting["transcript"]
        )

        now = datetime.now(timezone.utc)
        async with pool.acquire() as conn:
            await conn.execute(
                """
                UPDATE meetings
                SET summary = $1, key_points = $2, action_items = $3,
                    decisions = $4, participants = $5,
                    status = 'completed', updated_at = $6
                WHERE id = $7
                """,
                notes["summary"],
                json.dumps(notes["key_points"]),
                json.dumps(notes["action_items"]),
                json.dumps(notes["decisions"]),
                json.dumps(notes["participants"]),
                now,
                meeting_id,
            )
            row = await conn.fetchrow("SELECT * FROM meetings WHERE id = $1", meeting_id)

        return MeetingResponse(**row_to_dict(row))

    except Exception as e:
        async with pool.acquire() as conn:
            await conn.execute(
                "UPDATE meetings SET status = 'error', updated_at = $1 WHERE id = $2",
                datetime.now(timezone.utc), meeting_id,
            )
        raise HTTPException(status_code=500, detail=f"Note generation failed: {str(e)}")


# ─── Process (transcribe + generate in one call) ───────────────────────────────

@app.post("/api/meetings/{meeting_id}/process", response_model=MeetingResponse)
async def process_meeting(meeting_id: str):
    await transcribe_meeting(meeting_id)
    return await generate_notes(meeting_id)


# ─── Live recording ────────────────────────────────────────────────────────────

@app.post("/api/record/start", response_model=MeetingResponse)
async def start_recording(title: Optional[str] = None):
    meeting_id    = str(uuid.uuid4())
    now           = datetime.now(timezone.utc)
    meeting_title = title or f"Live Meeting {now.strftime('%Y-%m-%d %H:%M')}"
    filename      = f"{meeting_id}.webm"
    filepath      = UPLOAD_DIR / filename

    pool = await get_pool()
    async with pool.acquire() as conn:
        await conn.execute(
            """
            INSERT INTO meetings
                (id, title, filename, filepath, status, created_at, updated_at)
            VALUES ($1, $2, $3, $4, 'recording', $5, $5)
            """,
            meeting_id, meeting_title, filename, str(filepath), now,
        )
        row = await conn.fetchrow("SELECT * FROM meetings WHERE id = $1", meeting_id)

    return MeetingResponse(**row_to_dict(row))


@app.post("/api/record/{meeting_id}/chunk")
async def upload_chunk(meeting_id: str, file: UploadFile = File(...)):
    pool = await get_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            "SELECT filepath FROM meetings WHERE id = $1", meeting_id
        )
        if not row:
            raise HTTPException(status_code=404, detail="Meeting not found")
        filepath = row["filepath"]

    content = await file.read()
    with open(filepath, "ab") as f:
        f.write(content)

    return {"status": "ok", "meeting_id": meeting_id}


@app.post("/api/record/{meeting_id}/stop", response_model=MeetingResponse)
async def stop_recording(meeting_id: str):
    pool = await get_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow("SELECT id FROM meetings WHERE id = $1", meeting_id)
        if not row:
            raise HTTPException(status_code=404, detail="Meeting not found")
        await conn.execute(
            "UPDATE meetings SET status = 'uploaded', updated_at = $1 WHERE id = $2",
            datetime.now(timezone.utc), meeting_id,
        )

    await transcribe_meeting(meeting_id)
    return await generate_notes(meeting_id)


# ─── CRUD ──────────────────────────────────────────────────────────────────────

@app.get("/api/meetings", response_model=list[MeetingListItem])
async def list_meetings():
    pool = await get_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT id, title, filename, status, language, duration_seconds, created_at
            FROM meetings
            ORDER BY created_at DESC
            """
        )
    return [MeetingListItem(**row_to_dict(r)) for r in rows]


@app.get("/api/meetings/{meeting_id}", response_model=MeetingResponse)
async def get_meeting(meeting_id: str):
    pool = await get_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow("SELECT * FROM meetings WHERE id = $1", meeting_id)
    if not row:
        raise HTTPException(status_code=404, detail="Meeting not found")
    return MeetingResponse(**row_to_dict(row))


@app.put("/api/meetings/{meeting_id}/title", response_model=MeetingResponse)
async def update_title(meeting_id: str, body: UpdateTitleRequest):
    pool = await get_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow("SELECT id FROM meetings WHERE id = $1", meeting_id)
        if not row:
            raise HTTPException(status_code=404, detail="Meeting not found")
        await conn.execute(
            "UPDATE meetings SET title = $1, updated_at = $2 WHERE id = $3",
            body.title, datetime.now(timezone.utc), meeting_id,
        )
        row = await conn.fetchrow("SELECT * FROM meetings WHERE id = $1", meeting_id)
    return MeetingResponse(**row_to_dict(row))


@app.delete("/api/meetings/{meeting_id}")
async def delete_meeting(meeting_id: str):
    pool = await get_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            "SELECT filepath FROM meetings WHERE id = $1", meeting_id
        )
        if not row:
            raise HTTPException(status_code=404, detail="Meeting not found")
        filepath = Path(row["filepath"])
        if filepath.exists():
            filepath.unlink()
        await conn.execute("DELETE FROM meetings WHERE id = $1", meeting_id)
    return {"status": "deleted", "id": meeting_id}

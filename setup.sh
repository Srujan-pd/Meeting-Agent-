#!/bin/bash
set -e

echo ""
echo "╔══════════════════════════════════════════╗"
echo "║     Meeting Notes Agent - Setup          ║"
echo "╚══════════════════════════════════════════╝"
echo ""

# ── Check Python ──────────────────────────────────────────────
echo "→ Checking Python..."
if ! command -v python3 &>/dev/null; then
  echo "✗ Python 3 not found. Install from https://python.org"
  exit 1
fi
PYTHON_VER=$(python3 --version 2>&1 | awk '{print $2}')
echo "  ✓ Python $PYTHON_VER"

# ── Check Node ────────────────────────────────────────────────
echo "→ Checking Node.js..."
if ! command -v node &>/dev/null; then
  echo "✗ Node.js not found. Install from https://nodejs.org (v18+)"
  exit 1
fi
NODE_VER=$(node --version)
echo "  ✓ Node $NODE_VER"

# ── Check ffmpeg (required by Whisper) ───────────────────────
echo "→ Checking ffmpeg..."
if ! command -v ffmpeg &>/dev/null; then
  echo ""
  echo "  ✗ ffmpeg not found. Install it:"
  echo "    macOS:   brew install ffmpeg"
  echo "    Ubuntu:  sudo apt install ffmpeg"
  echo "    Windows: https://ffmpeg.org/download.html"
  echo ""
  echo "  ffmpeg is required for audio processing. Please install it and re-run."
  exit 1
fi
echo "  ✓ ffmpeg found"

# ── Backend setup ─────────────────────────────────────────────
echo ""
echo "→ Setting up backend..."
cd backend

if [ ! -d "venv" ]; then
  python3 -m venv venv
  echo "  ✓ Virtual environment created"
fi

source venv/bin/activate
pip install --upgrade pip -q
pip install -r requirements.txt -q
echo "  ✓ Python dependencies installed"

# Download Whisper base model
echo "  → Pre-downloading Whisper 'base' model (~145MB)..."
python3 -c "import whisper; whisper.load_model('base')" 2>&1 | tail -2
echo "  ✓ Whisper model ready"

deactivate
cd ..

# ── Frontend setup ────────────────────────────────────────────
echo ""
echo "→ Setting up frontend..."
cd frontend
npm install --silent
echo "  ✓ Node dependencies installed"
cd ..

echo ""
echo "╔══════════════════════════════════════════╗"
echo "║  ✓ Setup complete!                       ║"
echo "║                                          ║"
echo "║  Run:  ./start.sh                        ║"
echo "╚══════════════════════════════════════════╝"
echo ""

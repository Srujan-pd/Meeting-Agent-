#!/bin/bash

echo ""
echo "╔══════════════════════════════════════════╗"
echo "║     Meeting Notes Agent - Starting       ║"
echo "╚══════════════════════════════════════════╝"
echo ""

# Trap Ctrl+C to kill both processes
trap 'echo ""; echo "Shutting down..."; kill $(jobs -p) 2>/dev/null; exit' INT

# ── Start backend ─────────────────────────────────────────────
echo "→ Starting backend on http://localhost:8000 ..."
cd backend
source venv/bin/activate
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload &
BACKEND_PID=$!
deactivate
cd ..

# Wait for backend to be ready
sleep 3

# ── Start frontend ────────────────────────────────────────────
echo "→ Starting frontend on http://localhost:5173 ..."
cd frontend
npm run dev &
FRONTEND_PID=$!
cd ..

echo ""
echo "╔══════════════════════════════════════════════════════╗"
echo "║  ✓ Meeting Notes Agent is running!                   ║"
echo "║                                                      ║"
echo "║  Open in browser:  http://localhost:5173             ║"
echo "║  API docs:         http://localhost:8000/docs        ║"
echo "║                                                      ║"
echo "║  Press Ctrl+C to stop                               ║"
echo "╚══════════════════════════════════════════════════════╝"
echo ""

# Wait for both
wait $BACKEND_PID $FRONTEND_PID

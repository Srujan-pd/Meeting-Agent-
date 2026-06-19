@echo off
echo.
echo ==========================================
echo   Meeting Notes Agent - Starting
echo ==========================================
echo.

:: Start backend in new window
echo Starting backend...
cd backend
start "Backend" cmd /k "venv\Scripts\activate.bat && uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload"
cd ..

:: Wait a moment
timeout /t 3 /nobreak >nul

:: Start frontend in new window
echo Starting frontend...
cd frontend
start "Frontend" cmd /k "npm run dev"
cd ..

echo.
echo ==========================================
echo   Meeting Notes Agent is running!
echo.
echo   Open:  http://localhost:5173
echo   API:   http://localhost:8000/docs
echo.
echo   Close the Backend and Frontend windows
echo   to stop the app.
echo ==========================================
echo.
pause

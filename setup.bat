@echo off
echo.
echo ==========================================
echo   Meeting Notes Agent - Setup (Windows)
echo ==========================================
echo.

:: Check Python
python --version >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python not found. Download from https://python.org
    pause & exit /b 1
)
echo [OK] Python found

:: Check Node
node --version >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js not found. Download from https://nodejs.org
    pause & exit /b 1
)
echo [OK] Node.js found

:: Check ffmpeg
ffmpeg -version >nul 2>&1
if errorlevel 1 (
    echo.
    echo [ERROR] ffmpeg not found.
    echo   1. Download from https://ffmpeg.org/download.html
    echo   2. Extract and add the bin folder to your PATH
    echo   3. Re-run this script
    echo.
    pause & exit /b 1
)
echo [OK] ffmpeg found

:: Backend
echo.
echo Setting up backend...
cd backend
if not exist venv (
    python -m venv venv
    echo [OK] Virtual environment created
)
call venv\Scripts\activate.bat
pip install --upgrade pip -q
pip install -r requirements.txt -q
echo [OK] Python packages installed

echo Pre-downloading Whisper model...
python -c "import whisper; whisper.load_model('base')"
echo [OK] Whisper model ready

call venv\Scripts\deactivate.bat
cd ..

:: Frontend
echo.
echo Setting up frontend...
cd frontend
call npm install --silent
echo [OK] Node packages installed
cd ..

echo.
echo ==========================================
echo   Setup complete!
echo   Run:  start.bat
echo ==========================================
pause

@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo === تشغيل نظام فاتورتي QR (Offline - SQLite) ===
echo افتح المتصفح على: http://localhost:8090
start "" http://localhost:8090
python -m uvicorn app:app --host 127.0.0.1 --port 8090
pause

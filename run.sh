#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
echo "=== تشغيل نظام فاتورتي QR (Offline • SQLite) ==="
echo "افتح المتصفح على: http://localhost:8090"
python3 -m uvicorn app:app --host 127.0.0.1 --port 8090

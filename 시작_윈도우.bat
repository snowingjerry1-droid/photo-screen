@echo off
rem Windows: show photos/GIFs on top of the screen (no install needed)
cd /d "%~dp0"
start "" powershell -NoProfile -ExecutionPolicy Bypass -STA -WindowStyle Hidden -File "%~dp0windows\overlay.ps1"

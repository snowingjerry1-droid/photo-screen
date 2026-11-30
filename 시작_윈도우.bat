@echo off
cd /d "%~dp0"
chcp 65001 >nul
python player.py
if errorlevel 1 py player.py
pause

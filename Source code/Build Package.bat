@echo off
rem Builds the .package file from the source folder.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Build Package.ps1"
pause

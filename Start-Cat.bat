@echo off
cd /d "%~dp0"
if exist "dist\British-Shorthair-Cat-Tauri.exe" (
  start "" "dist\British-Shorthair-Cat-Tauri.exe"
) else if exist "src-tauri\target\release\british-shorthair-cat.exe" (
  start "" "src-tauri\target\release\british-shorthair-cat.exe"
) else (
  start "" ".\node_modules\.bin\electron.cmd" .
)

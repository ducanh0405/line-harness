@echo off
rem jarvis = Claude Code as supervisor, Antigravity CLI as worker. "jarvis agy" opens Antigravity directly.
if /i "%~1"=="agy" goto agy
rem Full path first: cmd can fail to find claude on PATH even when PowerShell does.
setlocal
set "CLAUDE=%USERPROFILE%\.local\bin\claude.exe"
if not exist "%CLAUDE%" set "CLAUDE=claude"
"%CLAUDE%" --append-system-prompt-file "%USERPROFILE%\.gemini\jarvis\supervisor.md" --settings "%USERPROFILE%\.gemini\jarvis\claude-settings.json" --plugin-dir "%USERPROFILE%\.gemini\jarvis\plugin" --plugin-dir "%USERPROFILE%\.gemini\jarvis\mods" --effort high %*
exit /b
:agy
shift
"%USERPROFILE%\.gemini\bin\agy.exe" %1 %2 %3 %4 %5 %6 %7 %8 %9

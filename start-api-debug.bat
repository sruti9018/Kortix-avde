@echo off
cd /d "C:\Users\Sruti Sivashankar\OneDrive\Desktop\Kortix\AI-Management-System\apps\api"
echo Starting API server... > "%TEMP%\api-start.log"
bun --env-file=.env.local run --hot src/index.ts > "%TEMP%\api.log" 2>&1
echo API exited with code %ERRORLEVEL% >> "%TEMP%\api-start.log"

@echo off
rem ASCII only - DF single login
cd /d "%~dp0"
set "NODE=C:\Program Files\nodejs\node.exe"
set HEADLESS=0
set TAG=DF
set BRAND=7
"%NODE%" login.cjs
"%NODE%" push-state-to-prod.cjs DF 7
echo ===== DF login flow done
pause

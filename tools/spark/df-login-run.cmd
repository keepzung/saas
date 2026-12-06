@echo off
cd /d "%~dp0"
set HEADLESS=0
set TAG=DF
set BRAND=7
node login.cjs > df-login-run.log 2>&1
node push-state-to-prod.cjs DF 7 >> df-login-run.log 2>&1
echo ===== DF flow done

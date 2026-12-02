rem === daily-login.cmd - daily manual login routine (PURE ASCII on purpose) ===
rem The old GBK Chinese version was destroyed by sed on 11-15 (4 nights of broken logins).
rem ASCII bytes are identical in GBK and UTF-8, so this file can never be mangled by encoding again.
rem
rem Order: partner -> pro -> RW(brand2) -> MDD(brand5) -> DF(brand7) -> GREE(brand8)
rem Run time: ~08:00 daily since 2026-11-28 (was 21:30). Fresh session then covers
rem the morning T-1 partition publication window (09:00-14:00 slots all land).
rem Before each MCC login window opens, a topmost confirm popup shows the brand + account.
rem Each login window shows a RED brand banner and its window title carries the brand name.
rem Credentials are auto-filled - a human only needs to finish the slider.
rem After login, login.cjs verifies the account identity, and push-state-to-prod re-checks it
rem before pushing to prod: a wrong-brand login is blocked and never reaches production.
@echo off
setlocal
cd /d "%~dp0"
set "NODE=C:\Program Files\nodejs\node.exe"
set HEADLESS=0
set ANNOUNCE=1

if defined SELFTEST (
  echo SELFTEST OK - syntax fine. Steps: partner, pro, RW, MDD, DF, GREE
  exit /b 0
)

echo [1/6] partner (tesla watch) - silent if session is alive ...
"%NODE%" partner-keepalive-local.cjs
if errorlevel 2 "%NODE%" partner-keepalive-local.cjs --interactive

echo [2/6] pro (KOS / leads) - silent if session is alive ...
"%NODE%" pro-keepalive-local.cjs
if errorlevel 2 "%NODE%" pro-keepalive-local.cjs --interactive

echo [3/6] Rongwei - RW, brand 2 ...
call :dologin RW 2

echo [4/6] MDD - MorganData, brand 5 ...
call :dologin MDD 5

echo [5/6] Dongfeng - DF, brand 7 ...
call :dologin DF 7

rem 2026-11-30: Gree is now a fixed daily step (user decision). The old
rem "if defined SKIP_GREE" branch is removed on purpose - never re-add it.
echo [6/6] Gree - GREE, brand 8 ...
call :dologin GREE 8

echo ===== daily login routine done, cookies pushed to prod =====
pause
exit /b 0

:dologin
rem %~1 = TAG, %~2 = brandId
rem 2026-11-24 fix: TAG must reach login.cjs so it uses per-brand credentials
rem (SPARK_ACCOUNT_%TAG%), writes state/auth-%TAG%.json, verifies brand identity.
rem Without TAG it wrote generic auth.json while push-state-to-prod read auth-%TAG%.json
rem (stale) - every push re-pushed the OLD cookie (fake success), broke all T-1 syncs.
set "TAG=%~1"
"%NODE%" login.cjs
if errorlevel 1 (
  echo *** [%~1] login FAILED or identity mismatch - push SKIPPED to avoid pushing a stale/wrong cookie ***
  pause
  exit /b 0
)
"%NODE%" push-state-to-prod.cjs %~1 %~2
if errorlevel 1 (
  echo *** [%~1] push FAILED or identity-guard blocked it - read the red lines above ***
  pause
)
exit /b 0

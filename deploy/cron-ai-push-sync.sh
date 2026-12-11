#!/bin/bash
# AI 笔记推送同步（特斯拉 brand6）：partner 素材推送列表拉取落库 + 登录态自愈
# 依赖：backend/.env 的 PARTNER_PUSH_USER/PARTNER_PUSH_PASS（李璐账号，重登用）
# 自愈：同步报「登录态已失效/未配置」→ 自动跑 assist-login-push-source.cjs 重登 → 重试一次
#       （重登遇六宫格验证码会超时失败，等下一波；连续失败由 session-watch 企微告警）
# 以 root 运行（chromium 在 /root/.cache/ms-playwright，deploy 用户不可读）。
# 推送→发布有审核链路，发布表现次日回填：每天 10:20 / 16:20 / 22:20 三波。
set -u
export PATH="/usr/local/bin:/usr/local/sbin:/usr/bin:/bin:$PATH"
LOG=/opt/saas/logs/ai-push-sync.log
ENV_FILE=/opt/saas/backend/.env
mkdir -p /opt/saas/logs

exec 9>/tmp/ai-push-sync.lock
if ! flock -xn 9; then echo "$(date '+%F %T') lock busy, skip" >> "$LOG"; exit 0; fi

log() { echo "$(date '+%F %T') $*" >> "$LOG"; }

do_sync() {
  local SECRET TOKEN
  SECRET=$(grep "^JWT_SECRET=" "$ENV_FILE" | head -1 | cut -d= -f2- | tr -d '"')
  if [ -z "$SECRET" ]; then log "no JWT_SECRET found"; return 1; fi
  cd /opt/saas/backend || return 1
  TOKEN=$(/usr/local/bin/node -e "const jwt=require('jsonwebtoken');console.log(jwt.sign({sub:1},process.argv[1],{expiresIn:'10m'}))" "$SECRET")
  curl -s -m 120 -X POST http://127.0.0.1:3000/api/agency-api/kox/ai-push/sync -H "token: $TOKEN" -H "Content-Type: application/json" -d '{"brandId":6}'
}

log "===== ai-push sync start ====="
RESP=$(do_sync)
log "sync: $RESP"

if echo "$RESP" | grep -q "登录态已失效\|未配置"; then
  PU=$(grep "^PARTNER_PUSH_USER=" "$ENV_FILE" | head -1 | cut -d= -f2- | tr -d '"')
  PP=$(grep "^PARTNER_PUSH_PASS=" "$ENV_FILE" | head -1 | cut -d= -f2- | tr -d '"')
  if [ -n "$PU" ] && [ -n "$PP" ]; then
    log "登录态失效, 自动重登 (assist-login-push-source) ..."
    ( cd /opt/saas/tools/spark && timeout 220 node assist-login-push-source.cjs 6 "$PU" "$PP" ) >> "$LOG" 2>&1
    RESP2=$(do_sync)
    log "retry: $RESP2"
  else
    log "登录态失效且未配置 PARTNER_PUSH_USER/PASS, 跳过自愈"
  fi
fi
log "===== ai-push sync done ====="

#!/bin/bash
# AI 笔记推送同步（特斯拉 brand6）：partner 素材推送列表拉取落库
# 前提：PartnerPushConfig(brand 6) 已配置能看见创建人（李璐）素材的 partner 登录态 cookie；
# 未配置/cookie 失效时静默失败（页面「同步推送记录」按钮与手动 curl 亦可触发同一端点）。
# 推送→发布有审核链路，发布表现次日回填：每天 10:20 / 16:20 / 22:20 三波。
set -u
export PATH="/usr/local/bin:/usr/local/sbin:/usr/bin:/bin:$PATH"
LOCK=/tmp/ai-push-sync.lock
LOG=/opt/saas/logs/ai-push-sync.log
mkdir -p /opt/saas/logs
echo "===== $(date '+%F %T') ai-push sync start =====" >> "$LOG"
flock -xn "$LOCK" -c '
  # /proc environ 仅 root 可读；deploy 用户从 backend/.env 取（与 trigger-sync.cjs 同源）
  SECRET=$(grep "^JWT_SECRET=" /opt/saas/backend/.env | head -1 | cut -d= -f2- | tr -d "\"'"'"'")
  if [ -z "$SECRET" ]; then echo "no JWT_SECRET found" >> '"$LOG"'; exit 1; fi
  cd /opt/saas/backend
  TOKEN=$(/usr/local/bin/node -e "const jwt=require(\"jsonwebtoken\");console.log(jwt.sign({sub:1},process.argv[1],{expiresIn:\"10m\"}))" "$SECRET")
  curl -s -X POST http://127.0.0.1:3000/api/agency-api/kox/ai-push/sync -H "token: $TOKEN" -H "Content-Type: application/json" -d "{\"brandId\":6}" >> '"$LOG"' 2>&1
  echo "" >> '"$LOG"'
' || echo "lock busy, skip" >> "$LOG"
echo "===== $(date '+%F %T') ai-push sync done =====" >> "$LOG"

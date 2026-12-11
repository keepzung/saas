#!/usr/bin/env bash
#=============================================================================
# deploy.sh — 发布脚本（服务器上以部署用户执行）
# 作用：拉取代码 → 后端依赖/迁移/构建/重启 → 前端依赖/构建/发布到 Nginx 目录
# 可重复执行（日常更新入口）
#
# 用法：
#   bash /opt/saas/deploy/deploy.sh
# 注意：必须始终以 root 运行（与线上一致）。历史上曾以 deploy 用户执行过一次，
# 产生 /home/deploy/.pm2 第二个 PM2 实例，与 root 实例互抢 3000 端口，
# 导致 saas-api 崩溃循环数千次、外部 fetch 假失败。如发现双实例：
#   PM2_HOME=/home/deploy/.pm2 pm2 kill && kill $(ss -ltnp | grep :3000 的 pid)
#=============================================================================
set -euo pipefail

# ── 部署纪律（强制）────────────────────────────────────────────────
# 只允许 root 部署。以其他用户执行会产生第二 PM2 实例互抢 3000 端口，
# 并因属主混乱导致后续部署 EACCES（历史事故：崩溃循环数千次）。
if [ "$(id -u)" -ne 0 ]; then
  echo "⛔ 禁止以 $(whoami) 用户部署。请使用：" >&2
  echo "    bash /opt/saas/deploy/deploy.sh    # 以 root 执行" >&2
  exit 1
fi

APP_DIR="${APP_DIR:-/opt/saas}"
BRANCH="${BRANCH:-main}"
WEB_DIR="${WEB_DIR:-/var/www/saas-web}"
PM2_APP="${PM2_APP:-saas-api}"

cd "$APP_DIR"

echo "==> [1/7] 拉取最新代码（${BRANCH}）"
git fetch origin "$BRANCH"
git reset --hard "origin/${BRANCH}"
chmod 755 /opt/saas/deploy/*.sh 2>/dev/null || true

echo "==> [2/7] 后端依赖"
cd "$APP_DIR/backend"
npm ci --registry=https://registry.npmmirror.com || npm ci

if [ ! -f .env ]; then
  echo "错误：缺少 $APP_DIR/backend/.env，请先创建（参考 .env.example）" >&2
  exit 1
fi

echo "==> [3/7] 数据库迁移（prisma migrate deploy）"
npx prisma generate
npx prisma migrate deploy

echo "==> [4/7] 后端构建"
npm run build

echo "==> [5/7] 重启后端（PM2: ${PM2_APP}）"
# 先解除 PM2 管理（restart 对曾停止的进程不读 dump env，历史坑），再杀掉一切
# 残留的 3000 端口占用者（僵尸/第二实例），最后全新拉起——杜绝 EADDRINUSE 崩溃循环。
pm2 delete "$PM2_APP" 2>/dev/null || true
fuser -k 3000/tcp 2>/dev/null || true
sleep 1
NODE_OPTIONS=--max-old-space-size=2048 pm2 start dist/main.js --name "$PM2_APP"
pm2 save

echo "==> [5.5/7] 确保会话保活守护（saas-keepalive，MCC/partner cookie 自动重登）"
if ! pm2 describe saas-keepalive >/dev/null 2>&1; then
  pm2 start "$APP_DIR/tools/spark/keepalive-daemon.cjs" --name saas-keepalive
fi
pm2 save

echo "==> [6/7] 前端依赖与构建"
cd "$APP_DIR/frontend"
npm ci --registry=https://registry.npmmirror.com || npm ci
npm run build

echo "==> [7/7] 发布前端到 ${WEB_DIR}"
mkdir -p "$WEB_DIR"
rm -rf "${WEB_DIR:?}"/*
cp -r dist/* "$WEB_DIR"/

echo ""
echo "==> [8/8] 健康检查（失败即退出非零，部署不算成功）"
ok=0
code=""
for i in $(seq 1 20); do
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 \
    http://127.0.0.1:3000/api/agency-api/brand/myList 2>/dev/null || true)
  # 未登录访问返回 401 包络即为存活；200 是兼容某些放行路由
  if [ "$code" = "401" ] || [ "$code" = "200" ]; then ok=1; break; fi
  sleep 2
done
if [ "$ok" != "1" ]; then
  echo "⛔ 后端健康检查失败（最后状态码: ${code:-无响应}），排查：pm2 logs saas-api --lines 50" >&2
  exit 1
fi
front=$(curl -sk -o /dev/null -w '%{http_code}' --max-time 5 \
  -H 'Host: marketineok.com' https://127.0.0.1/ 2>/dev/null || true)
if [ "$front" != "200" ]; then
  echo "⛔ 前端健康检查失败（状态码: ${front:-无响应}）" >&2
  exit 1
fi
echo "✅ 后端(${code} 包络) + 前端(200) 均正常"
pm2 ls

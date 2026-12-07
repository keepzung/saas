#!/bin/bash
# 分段全量收割接力：平台分页组件单会话连续跳页约 100~170 页后不再发请求（无风控、纯组件上限），
# 每段止步后换进程从 state/ui-notes-progress.txt 续跑；跑满 $1 页后执行 KoxNote 累计主字段重算（一次性）
cd "$(dirname "$0")"
export NODE_PATH=/opt/saas/backend/node_modules
TOTAL=${1:-1635}
export UI_NOTES_PAGES=$TOTAL
# FRESH=1：全新一轮（周报式定期跑必须带，否则沿用上次已跑满的进度文件秒判完成）
if [ "${FRESH:-0}" = "1" ]; then echo 1 > state/ui-notes-progress.txt; echo "[seg] FRESH 重置进度 $(date +%H:%M:%S)"; fi
for round in $(seq 1 20); do
  P=$(cat state/ui-notes-progress.txt 2>/dev/null || echo 1)
  if [ "$P" -ge "$TOTAL" ]; then echo "[seg] $P/$TOTAL 收割完成 $(date +%H:%M:%S)"; break; fi
  echo "[seg] round=$round 续跑 from $((P + 1)) $(date +%H:%M:%S)"
  node --max-old-space-size=1024 sync-juguang-content.cjs --ui-notes --from-page $((P + 1)) >> /opt/saas/logs/ui-notes-full.log 2>&1
  sleep 15
done
P=$(cat state/ui-notes-progress.txt 2>/dev/null || echo 0)
if [ "$P" -ge "$TOTAL" ]; then
  echo "[seg] 开始 KoxNote 重算 $(date +%H:%M:%S)"
  node recompute-koxnote-from-notedaily.cjs --apply >> /opt/saas/logs/ui-notes-full.log 2>&1
  echo "[seg] 全部完成 $P/$TOTAL + recompute $(date +%H:%M:%S)"
else
  echo "[seg] 未跑满($P/$TOTAL)，跳过重算（勿在半量数据上跑 --apply）"
fi

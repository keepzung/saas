#!/bin/bash
# 星火笔记链早鸟探针（12-07）：其他工作区笔记数"平台一出就落"——
# 比固定 11:45/11:50 槽提前数小时的机会性拉取；T-1 已落库(>0 行)则跳过，未落则跑完整链（复用 cron-sync-brand-notes.sh 的锁/重试/日志）
# 用法: bash cron-brand-notes-probe.sh <brandId>   建议 cron 08:35/09:35/10:35 三次 + 原槽兜底
set -u
BRAND="${1:-7}"
export PATH="/usr/local/bin:/usr/local/sbin:/usr/bin:/bin:$PATH"
LOG="/opt/saas/logs/brand-notes-probe-$BRAND.log"
mkdir -p /opt/saas/logs
CNT=$(/usr/local/bin/node -e "
const { createRequire } = require('module');
const req = createRequire('/opt/saas/backend/noop.js');
const { PrismaClient } = req('@prisma/client');
const p = new PrismaClient();
// T-1 数据日：KoxNoteDailyStat.day = 数据日的 UTC 零点桶（12-07 实证，非 16:00 桶）
const bjToday = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const bkt = new Date(new Date(bjToday + 'T00:00:00Z').getTime() - 86400000);
p.koxNoteDailyStat.count({ where: { brandId: $BRAND, day: bkt } }).then(async (c) => { console.log(c); await p.\$disconnect(); }).catch(() => { console.log(-1); process.exit(0); });
")
if [ "$CNT" -gt 0 ] 2>/dev/null; then
  echo "===== $(date '+%F %T') b$BRAND probe: T-1 已落 ${CNT} 行，跳过 =====" >> "$LOG"
  exit 0
fi
echo "===== $(date '+%F %T') b$BRAND probe: T-1 未落(count=$CNT)，触发完整链 =====" >> "$LOG"
bash /opt/saas/deploy/cron-sync-brand-notes.sh "$BRAND"
echo "===== $(date '+%F %T') b$BRAND probe 完成 =====" >> "$LOG"

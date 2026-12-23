#!/bin/bash
# 特斯拉走查历史补数（赞评藏转分项，2026-12-23 启动）：
#   - 12-21：全量补跑（FORCE_DD=[D,D]，当日原走查限频中断仅 600/2970 行）——建缺失行(带四列)+补空列
#   - 12-05~12-20、12-22：FILL_ONLY 补空模式——只补已存在行四列，绝不建行（防重算曝光重复累加）
# 🔴历史日必须 [D,D] 窗口（先打 END 再打 START），[D,今天] 的 noteData 会算到最新物化日
# 排程安全：每天补一日前等待无走查进程（含 --ui-stat），并避开 09:35-10:30 / 14:35-16:00 cron 槽；
# 限频由脚本自带冷却消化，全程约 1~2 天。
LOG=/opt/saas/logs/ui-notes-fill-engage.log
wait_idle() {
  while true; do
    # 锚定绝对路径 node（cron/驱动都用 /usr/local/bin/node 启动）：
    # 防误匹配 ssh 诊断命令 cmdline 里的脚本名（bash -c 不以此开头）
    if pgrep -f "^/usr/local/bin/node .*sync-juguang-content" >/dev/null; then sleep 180; continue; fi
    HM=$(date +%H%M)
    if [ "$HM" -ge 0935 ] && [ "$HM" -lt 1030 ]; then sleep 300; continue; fi
    if [ "$HM" -ge 1435 ] && [ "$HM" -lt 1600 ]; then sleep 300; continue; fi
    break
  done
}
echo "[fill-engage] $(date '+%F %T') 启动：等待走查空闲"
wait_idle
echo "[fill-engage] $(date '+%F %T') 开始 12-21 全量补跑(FORCE_DD)"
UI_NOTES_FORCE_DD=1 /usr/local/bin/node /opt/saas/tools/spark/sync-juguang-content.cjs --ui-notes --start 2026-12-21 --end 2026-12-21
echo "[fill-engage] $(date '+%F %T') 12-21 结束 rc=$?"
sleep 120
for D in 05 06 07 08 09 10 11 12 13 14 15 16 17 18 19 20 22; do
  DAY=2026-12-$D
  wait_idle
  echo "[fill-engage] $(date '+%F %T') 开始 $DAY (FILL_ONLY)"
  UI_NOTES_FILL_ONLY=1 /usr/local/bin/node /opt/saas/tools/spark/sync-juguang-content.cjs --ui-notes --start $DAY --end $DAY
  echo "[fill-engage] $(date '+%F %T') $DAY 结束 rc=$?"
  sleep 120
done
echo "[fill-engage] $(date '+%F %T') 全部完成"

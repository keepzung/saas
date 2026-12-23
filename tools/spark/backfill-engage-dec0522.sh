#!/bin/bash
# 特斯拉走查历史补数（赞评藏转分项，2026-12-23 启动）：
#   - 12-21：全量补跑（FORCE_DD=[D,D]，当日原走查限频中断仅 600/2970 行）——建缺失行(带四列)+补空列
#   - 12-05~12-20、12-22：FILL_ONLY 补空模式——只补已存在行四列，绝不建行（防重算曝光重复累加）
# 🔴历史日必须 [D,D] 窗口（先切自定义预设、先打 END 再打 START），[D,今天] 的 noteData 会算到最新物化日
# 排程安全：每天补一日前等待无走查进程（含 --ui-stat），并避开 09:35-10:30 / 14:35-16:00 cron 槽；
# dateKey 校验失败/限频中断 rc≠0 的天，结尾统一重试两轮。全程约 1~2 天。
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
run_day() { # $1=DAY $2=mode
  wait_idle
  echo "[fill-engage] $(date '+%F %T') 开始 $1 ($2)"
  if [ "$2" = "FORCE_DD" ]; then
    UI_NOTES_FORCE_DD=1 /usr/local/bin/node /opt/saas/tools/spark/sync-juguang-content.cjs --ui-notes --start $1 --end $1
  else
    UI_NOTES_FILL_ONLY=1 /usr/local/bin/node /opt/saas/tools/spark/sync-juguang-content.cjs --ui-notes --start $1 --end $1
  fi
  RC=$?
  echo "[fill-engage] $(date '+%F %T') $1 结束 rc=$RC"
  return $RC
}
echo "[fill-engage] $(date '+%F %T') 启动：等待走查空闲"
PENDING="2026-12-21:FORCE_DD"
for D in 05 06 07 08 09 10 11 12 13 14 15 16 17 18 19 20 22; do
  PENDING="$PENDING 2026-12-$D:FILL"
done
for PASS in 1 2 3; do
  NEXT=""
  for ITEM in $PENDING; do
    run_day "${ITEM%%:*}" "${ITEM##*:}" || NEXT="$NEXT $ITEM"
    sleep 120
  done
  [ -z "$NEXT" ] && break
  echo "[fill-engage] $(date '+%F %T') 第${PASS}轮失败重试: $NEXT"
  PENDING="$NEXT"
done
echo "[fill-engage] $(date '+%F %T') 全部完成"

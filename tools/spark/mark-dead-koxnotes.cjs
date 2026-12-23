#!/usr/bin/env node
// brand6 KoxNote 删帖标记（热门内容/笔记排行页隐藏用，2026-12-23）：
//   信号=走查断流——笔记发布时间仍在走查覆盖窗（顶部约3000篇≈20天）内，
//   但最新采集日已无该笔记的行（断流≥5个采集日）→ 平台列表已移除=已删除 → 标 isDead/deadBy='walk'
//   自愈：walk 标记的笔记若重新出现走查行（重发/恢复）→ 撤标；deadBy='probe' 为直连探活权威标记不可撤（预留）。
//   采集健康门：最新采集日行数<1500 视为当日走查失败/半量，整天不判不撤（防误杀，同素材监测 L4 语义）。
// 已知盲区（12-22 素材监测同款实证）：部分已删笔记的走查行会以 0 曝光残留——这类靠本脚本判不了，
//   待后续 lazy 探活补齐；本脚本只做零风险判定，宁可漏判不误判。
// 用法: node mark-dead-koxnotes.cjs [--apply]（默认 dry-run）
const path = require('path');
const { createRequire } = require('module');
const ROOT = path.resolve(__dirname, '../..');
const backendRequire = createRequire(path.join(ROOT, 'backend', 'noop.js'));
const { PrismaClient } = backendRequire('@prisma/client');
const prisma = new PrismaClient();

const APPLY = process.argv.includes('--apply');
const GAP_DAYS = 5;      // 断流阈值（采集日）
const WINDOW_DAYS = 22;  // 走查覆盖窗（发布时间），比物理窗口 20 天留 2 天余量

(async () => {
  const latestAgg = await prisma.koxContentNoteDaily.aggregate({ where: { brandId: 6 }, _max: { day: true } });
  const latestDay = latestAgg._max.day;
  if (!latestDay) { console.log('[mark-dead] 无采集行，退出'); await prisma.$disconnect(); return; }
  const rowsLatest = await prisma.koxContentNoteDaily.count({ where: { brandId: 6, day: latestDay } });
  if (rowsLatest < 1500) { console.log(`[mark-dead] 采集健康门未过（${latestDay.toISOString().slice(0, 10)} 仅 ${rowsLatest} 行<1500），本轮不判不撤`); await prisma.$disconnect(); return; }

  const windowLo = new Date(latestDay.getTime() - WINDOW_DAYS * 86400000);
  const gapLo = new Date(latestDay.getTime() - GAP_DAYS * 86400000);
  // 候选：覆盖窗内发布、未标死（含已标 walk 死待自愈检查的）——按笔记取最大采集日
  const cands = await prisma.$queryRawUnsafe(`
    SELECT k."noteId", k."isDead", k."deadBy", MAX(d."day") AS last_day
    FROM "KoxNote" k
    JOIN "KoxContentNoteDaily" d ON d."noteId" = k."noteId" AND d."brandId" = 6
    WHERE k."brandId" = 6 AND k."publishTime" >= '${windowLo.toISOString()}' AND k."isDead" = false
    GROUP BY k."noteId", k."isDead", k."deadBy"`);
  const toMark = cands.filter((c) => new Date(c.last_day) < gapLo);
  console.log(`[mark-dead] 最新采集日=${latestDay.toISOString().slice(0, 10)}(${rowsLatest}行) 候选=${cands.length} 断流≥${GAP_DAYS}天=${toMark.length}`);

  // 自愈：walk 标死的笔记重新有近期走查行 → 撤标（本轮最新采集日仍有行 = 活）
  const toHeal = await prisma.$queryRawUnsafe(`
    SELECT k."noteId" FROM "KoxNote" k
    JOIN "KoxContentNoteDaily" d ON d."noteId" = k."noteId" AND d."brandId" = 6 AND d."day" = '${latestDay.toISOString()}'
    WHERE k."brandId" = 6 AND k."isDead" = true AND k."deadBy" = 'walk'`);
  console.log(`[mark-dead] walk标死复现可自愈=${toHeal.length}`);

  if (!APPLY) { console.log('[mark-dead] dry-run（--apply 生效）'); await prisma.$disconnect(); return; }
  for (let i = 0; i < toMark.length; i += 500) {
    const ids = toMark.slice(i, i + 500).map((c) => c.noteId);
    await prisma.koxNote.updateMany({ where: { brandId: 6, noteId: { in: ids }, isDead: false }, data: { isDead: true, deadBy: 'walk' } });
  }
  for (let i = 0; i < toHeal.length; i += 500) {
    const ids = toHeal.slice(i, i + 500).map((c) => c.noteId);
    await prisma.koxNote.updateMany({ where: { brandId: 6, noteId: { in: ids }, isDead: true, deadBy: 'walk' }, data: { isDead: false, deadBy: null } });
  }
  console.log(`[mark-dead] 已标死 ${toMark.length} 条 / 自愈撤标 ${toHeal.length} 条`);
  await prisma.sparkSyncLog.create({
    data: { brandId: 6, syncType: 'koxnote_mark_dead', statDate: new Date(), fetched: cands.length, upserted: toMark.length, message: `walk断流标死${toMark.length} 自愈${toHeal.length} (latest=${latestDay.toISOString().slice(0, 10)}, ${rowsLatest}行)` },
  }).catch(() => {});
  await prisma.$disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });

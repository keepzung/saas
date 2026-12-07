#!/usr/bin/env node
// 增量重算 brand6 KoxNote 累计指标主字段：KoxNote += Σ(水位之后新落的单日行)
// 水位=上次重算已消费到的北京日，存 state/koxnote-recompute-watermark.txt；跑完推进到库内最大数据日
// 背景：平台改版后 noteData=单日值且只留最新日；KoxNote 累计主字段由本脚本统一补（ui-notes 不再直写指标）
// 用法: node recompute-koxnote-from-notedaily.cjs [--apply]（默认 dry-run 报告）；首跑若无水位文件需 --init-watermark YYYY-MM-DD
const path = require('path');
const fs = require('fs');
const { createRequire } = require('module');
const ROOT = path.resolve(__dirname, '../..');
const backendRequire = createRequire(path.join(ROOT, 'backend', 'noop.js'));
const { PrismaClient } = backendRequire('@prisma/client');
const prisma = new PrismaClient();

const APPLY = process.argv.includes('--apply');
const iwi = process.argv.indexOf('--init-watermark');
const STATE = path.join(__dirname, 'state', 'koxnote-recompute-watermark.txt');
const bjDay = (d) => new Date(new Date(d).getTime() + 8 * 3600_000).toISOString().slice(0, 10);

(async () => {
  let wm = fs.existsSync(STATE) ? fs.readFileSync(STATE, 'utf8').trim() : '';
  if (!wm) {
    if (iwi < 1 || !/^\d{4}-\d{2}-\d{2}$/.test(process.argv[iwi + 1] ?? '')) {
      console.error('[recompute] 无水位文件；首跑请 --init-watermark YYYY-MM-DD（已消费到的北京日，如 2026-12-05）');
      process.exit(1);
    }
    wm = process.argv[iwi + 1];
    if (APPLY) fs.mkdirSync(path.dirname(STATE), { recursive: true }), fs.writeFileSync(STATE, wm);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(wm)) { console.error(`[recompute] 水位格式异常: ${wm}`); process.exit(1); }
  const wb = `('${wm} 16:00:00'::timestamp)`; // 水位北京日对应的 UTC 桶，取严格大于
  const report = await prisma.$queryRawUnsafe(`
    SELECT count(*)::int AS notes,
           COALESCE(sum(s.imp), 0)::bigint AS imp_add,
           COALESCE(sum(s.rd), 0)::bigint AS read_add,
           COALESCE(sum(s.fw), 0)::bigint AS follow_add
    FROM (
      SELECT "noteId", SUM("impNum") imp, SUM("readFeedNum") rd, SUM("followCnt") fw
      FROM "KoxContentNoteDaily"
      WHERE "brandId" = 6 AND day > ${wb}
      GROUP BY "noteId"
    ) s`);
  console.log(`[recompute] 水位=${wm} 待增补笔记=${report[0].notes} 曝光+${report[0].imp_add} 阅读+${report[0].read_add} 关注+${report[0].follow_add}`);
  const maxRow = await prisma.$queryRawUnsafe(`SELECT MAX(day) mx FROM "KoxContentNoteDaily" WHERE "brandId" = 6`);
  const maxDay = maxRow[0]?.mx ? bjDay(new Date(maxRow[0].mx)) : wm;
  if (!APPLY) { console.log(`[recompute] dry-run（--apply 生效；将推进水位→${maxDay}）`); await prisma.$disconnect(); return; }
  if (report[0].notes > 0) {
    const r1 = await prisma.$executeRawUnsafe(`
      UPDATE "KoxNote" k
      SET exposure = COALESCE(k.exposure, 0) + s.imp,
          views = COALESCE(k.views, 0) + s.rd,
          "followCount" = COALESCE(k."followCount", 0) + s.fw
      FROM (
        SELECT "noteId", SUM("impNum") imp, SUM("readFeedNum") rd, SUM("followCnt") fw
        FROM "KoxContentNoteDaily"
        WHERE "brandId" = 6 AND day > ${wb}
        GROUP BY "noteId"
      ) s
      WHERE k."noteId" = s."noteId" AND k."brandId" = 6`);
    console.log(`[recompute] 已更新 ${r1} 条 KoxNote（likes/collects/comments/shares 无来源仍冻结12-03）`);
  } else {
    console.log('[recompute] 无新行，跳过 UPDATE');
  }
  fs.writeFileSync(STATE, String(maxDay));
  console.log(`[recompute] 水位推进 → ${maxDay}`);
  await prisma.sparkSyncLog.create({
    data: { brandId: 6, syncType: 'koxnote_recompute', statDate: new Date(), fetched: report[0].notes, upserted: Number(report[0].notes), message: `incremental recompute wm ${wm}→${maxDay} (+imp ${report[0].imp_add}, +read ${report[0].read_add}, +follow ${report[0].follow_add})` },
  }).catch(() => {});
  await prisma.$disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });

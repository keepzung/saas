#!/usr/bin/env node
// 重算 brand6 KoxNote 累计指标主字段：旧值(≈12-03累计) + 12-04起新管道落的单日行求和
// 背景：平台改版后 noteData=单日值，旧累计更新链断；ui-notes 全量收割后用 dateKey 桶行增量补回
// ⚠️ 一次性语义：每次运行都会把 cutoff 之后的行再加一遍——只在每次「全量收割」后跑一次，勿重复跑
// 用法: node recompute-koxnote-from-notedaily.cjs [--cutoff 2026-12-03] [--apply]（默认 dry-run 报告）
const path = require('path');
const { createRequire } = require('module');
const ROOT = path.resolve(__dirname, '../..');
const backendRequire = createRequire(path.join(ROOT, 'backend', 'noop.js'));
const { PrismaClient } = backendRequire('@prisma/client');
const prisma = new PrismaClient();

const APPLY = process.argv.includes('--apply');
const ci = process.argv.indexOf('--cutoff');
// cutoff=北京日 12-04 对应的 UTC 桶（该桶起新管道单日行）
const CUTOFF = ci > -1 ? process.argv[ci + 1] : '2026-12-03';

(async () => {
  const bucketExpr = `(t.${CUTOFF.slice(0, 4)} || '-' || ${Number(CUTOFF.slice(5, 7)) - 1}::text || '-' || lpad(${Number(CUTOFF.slice(8, 10))}::text, 2, '0') || ' 16:00+00')`;
  const report = await prisma.$queryRawUnsafe(`
    SELECT count(*)::int AS notes,
           COALESCE(sum(s.imp), 0)::bigint AS imp_add,
           COALESCE(sum(s.rd), 0)::bigint AS read_add,
           COALESCE(sum(s.fw), 0)::bigint AS follow_add
    FROM (
      SELECT "noteId", SUM("impNum") imp, SUM("readFeedNum") rd, SUM("followCnt") fw
      FROM "KoxContentNoteDaily"
      WHERE "brandId" = 6 AND day >= ${bucketExpr}
      GROUP BY "noteId"
    ) s`);
  console.log(`[recompute] cutoff=${CUTOFF}（北京日）待增补笔记=${report[0].notes} 曝光+${report[0].imp_add} 阅读+${report[0].read_add} 关注+${report[0].follow_add}`);
  if (!APPLY) { console.log('[recompute] dry-run（--apply 生效）'); await prisma.$disconnect(); return; }
  const r1 = await prisma.$executeRawUnsafe(`
    UPDATE "KoxNote" k
    SET exposure = COALESCE(k.exposure, 0) + s.imp,
        views = COALESCE(k.views, 0) + s.rd,
        "followCount" = COALESCE(k."followCount", 0) + s.fw,
        "statDate" = now()
    FROM (
      SELECT "noteId", SUM("impNum") imp, SUM("readFeedNum") rd, SUM("followCnt") fw
      FROM "KoxContentNoteDaily"
      WHERE "brandId" = 6 AND day >= ${bucketExpr}
      GROUP BY "noteId"
    ) s
    WHERE k."noteId" = s."noteId" AND k."brandId" = 6`);
  console.log(`[recompute] 已更新 ${r1} 条 KoxNote（exposure/views/followCount；likes/collects/comments/shares 无来源仍冻结12-03）`);
  await prisma.sparkSyncLog.create({
    data: { brandId: 6, syncType: 'koxnote_recompute', statDate: new Date(), fetched: report[0].notes, upserted: r1, message: `recompute exposure/views/follow += NoteDaily rows since ${CUTOFF} (imp +${report[0].imp_add}, read +${report[0].read_add})` },
  }).catch(() => {});
  await prisma.$disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });

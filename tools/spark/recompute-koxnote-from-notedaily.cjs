#!/usr/bin/env node
// 增量重算 brand6 KoxNote 累计指标主字段：KoxNote += Σ(fetchedAt 晚于水位的新行)
// 水位=上次重算时间戳（ISO），存 state/koxnote-recompute-watermark.txt；跑完推进到当前时刻
// 前提（ui-notes 已保证）：NoteDaily 行=真单日值（底栏 START=D + dateKey 校验），且已存在行不被覆盖
//   （值不可变语义，fetchedAt=首写时间）→ 同日多波次写入（日收割+周日全量）都能被各自行的时间戳正确消费
// 用法: node recompute-koxnote-from-notedaily.cjs [--apply]（默认 dry-run）；首跑/换语义 --init-now
const path = require('path');
const fs = require('fs');
const { createRequire } = require('module');
const ROOT = path.resolve(__dirname, '../..');
const backendRequire = createRequire(path.join(ROOT, 'backend', 'noop.js'));
const { PrismaClient } = backendRequire('@prisma/client');
const prisma = new PrismaClient();

const APPLY = process.argv.includes('--apply');
const INIT_NOW = process.argv.includes('--init-now');
const STATE = path.join(__dirname, 'state', 'koxnote-recompute-watermark.txt');

(async () => {
  let wm = fs.existsSync(STATE) ? fs.readFileSync(STATE, 'utf8').trim() : '';
  let ts = Date.parse(wm);
  if (Number.isNaN(ts)) {
    if (!INIT_NOW) { console.error('[recompute] 水位文件缺失/非时间戳；首跑请 --init-now'); process.exit(1); }
    ts = Date.now();
    if (APPLY) { fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, new Date(ts).toISOString()); }
    console.log(`[recompute] 水位初始化 → ${new Date(ts).toISOString()}（本次不消费）`);
    await prisma.$disconnect();
    return;
  }
  const since = `('${new Date(ts).toISOString()}'::timestamp)`; // fetchedAt=naive UTC
  const report = await prisma.$queryRawUnsafe(`
    SELECT count(*)::int AS notes,
           COALESCE(sum(s.imp), 0)::bigint AS imp_add,
           COALESCE(sum(s.rd), 0)::bigint AS read_add,
           COALESCE(sum(s.fw), 0)::bigint AS follow_add,
           COALESCE(sum(s.eng), 0)::bigint AS engage_add,
           COALESCE(sum(s.lk), 0)::bigint AS like_add
    FROM (
      SELECT "noteId", SUM("impNum") imp, SUM("readFeedNum") rd, SUM("followCnt") fw, SUM("engageCnt") eng, SUM("likeNum") lk
      FROM "KoxContentNoteDaily"
      WHERE "brandId" = 6 AND "fetchedAt" > ${since}
      GROUP BY "noteId"
    ) s`);
  console.log(`[recompute] 水位=${wm} 待消费笔记=${report[0].notes} 曝光+${report[0].imp_add} 阅读+${report[0].read_add} 关注+${report[0].follow_add} 互动+${report[0].engage_add} 赞+${report[0].like_add}`);
  if (!APPLY) { console.log('[recompute] dry-run（--apply 生效）'); await prisma.$disconnect(); return; }
  if (report[0].notes > 0) {
    const r1 = await prisma.$executeRawUnsafe(`
      UPDATE "KoxNote" k
      SET exposure = COALESCE(k.exposure, 0) + s.imp,
          views = COALESCE(k.views, 0) + s.rd,
          "followCount" = COALESCE(k."followCount", 0) + s.fw,
          "engageCnt" = COALESCE(k."engageCnt", 0) + s.eng,
          likes = COALESCE(k.likes, 0) + COALESCE(s.lk, 0),
          comments = COALESCE(k.comments, 0) + COALESCE(s.cm, 0),
          collects = COALESCE(k.collects, 0) + COALESCE(s.fv, 0),
          shares = COALESCE(k.shares, 0) + COALESCE(s.sh, 0)
      FROM (
        SELECT "noteId", SUM("impNum") imp, SUM("readFeedNum") rd, SUM("followCnt") fw, SUM("engageCnt") eng,
               SUM("likeNum") lk, SUM("cmtNum") cm, SUM("favNum") fv, SUM("shareNum") sh
        FROM "KoxContentNoteDaily"
        WHERE "brandId" = 6 AND "fetchedAt" > ${since}
        GROUP BY "noteId"
      ) s
      WHERE k."noteId" = s."noteId" AND k."brandId" = 6`);
    console.log(`[recompute] 已更新 ${r1} 条 KoxNote（赞评藏转分项自 12-24 起新行起恢复累计；engageCnt 与分项之和互验）`);
  } else {
    console.log('[recompute] 无新行，跳过 UPDATE');
  }
  const now = new Date().toISOString();
  fs.writeFileSync(STATE, now);
  console.log(`[recompute] 水位推进 → ${now}`);
  await prisma.sparkSyncLog.create({
    data: { brandId: 6, syncType: 'koxnote_recompute', statDate: new Date(), fetched: report[0].notes, upserted: Number(report[0].notes), message: `ts-watermark recompute ${wm}→${now} (+imp ${report[0].imp_add}, +read ${report[0].read_add}, +follow ${report[0].follow_add})` },
  }).catch(() => {});
  await prisma.$disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });

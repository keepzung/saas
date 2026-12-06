// 客户 Excel「笔记数据」发布事实 → KoxContentNoteDaily(逐笔记行) + KoxContentStatDaily(合计行) 回填
// 范围: 2026-01-01 ~ 2026-09-09 (09-10 起现口径已有数据); 仅导入 authorId ∈ KosAccount 的行(基线过滤, 用户确认)
// 用法: node import-content-note-facts.cjs /tmp/notelist-from-excel.json
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');
const backendRequire = createRequire(path.join(__dirname, '..', '..', 'backend', 'package.json'));
const { PrismaClient } = backendRequire('@prisma/client');
const BRAND_ID = 6;
const VS_ID = '68db742440b7020015e49785'; // 特斯拉KOS项目-基础 (stat-daily 合计行的既有惯例)
const VS_NAME = '特斯拉KOS项目-基础';
const F = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
const logf = (s) => { try { fs.appendFileSync('/opt/saas/logs/content-note-facts-import.log', `${new Date().toISOString()} ${s}\n`); } catch {} };

(async () => {
  const file = process.argv[2] || '/tmp/notelist-from-excel.json';
  const prisma = new PrismaClient();
  const kos = await prisma.kosAccount.findMany({ where: { brandId: BRAND_ID }, select: { id: true, authorId: true, nickname: true } });
  const byAuthor = new Map();
  for (const k of kos) { if (k.authorId && !byAuthor.has(k.authorId)) byAuthor.set(k.authorId, k); }

  const seen = new Set();
  const facts = new Map(); // noteId → {day, authorId→acc, publishTime}
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
  for (const line of lines) {
    let r; try { r = JSON.parse(line); } catch { continue; }
    const m = String(r.day || '').match(/(\d{4})\/(\d{1,2})\/(\d{1,2})/);
    const day = m ? `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}` : (r.day || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < '2026-01-01' || day > '2026-09-09') continue;
    if (!r.noteId || seen.has(r.noteId)) continue;
    seen.add(r.noteId);
    const acc = byAuthor.get(r.authorId);
    if (!acc) continue; // 非基线账号: 用户确认跳过
    facts.set(r.noteId, { day, acc, noteId: r.noteId });
  }
  logf(`范围内发布事实 ${facts.size} 条 (Excel 去重 ${seen.size}, 非基线跳过 ${seen.size - facts.size})`);
  console.log(`范围内发布事实 ${facts.size} 条 (Excel 去重 ${seen.size}, 非基线跳过 ${seen.size - facts.size})`);

  // 按日聚合(合计行用)
  const byDay = new Map();
  for (const [, f] of facts) byDay.set(f.day, (byDay.get(f.day) || 0) + 1);

  // ① 逐笔记行
  let done = 0;
  for (const [noteId, f] of facts) {
    const day = new Date(`${f.day}T00:00:00.000+08:00`);
    const pub = new Date(`${f.day}T00:00:00.000+08:00`);
    await prisma.koxContentNoteDaily.upsert({
      where: { brandId_noteId_day: { brandId: BRAND_ID, noteId, day } },
      update: { notePublishTime: pub, authorName: f.acc.nickname, fetchedAt: new Date() },
      create: {
        brandId: BRAND_ID, noteId, day, notePublishTime: pub,
        authorName: f.acc.nickname, impNum: 0, readFeedNum: 0, engageCnt: 0, followCnt: 0, fetchedAt: new Date(),
      },
    });
    done += 1;
    if (done % 2000 === 0) { logf(`逐笔记 upsert ${done}/${facts.size}`); console.log(`逐笔记 upsert ${done}/${facts.size}`); }
  }
  logf(`逐笔记完成 ${done}`);
  console.log(`=== 逐笔记完成: ${done} 行`);

  // ② 合计行(每天一行, 镜像 stat-daily 口径: vSellerId=基础)
  for (const [day, cnt] of byDay) {
    const dayDate = new Date(`${day}T00:00:00.000+08:00`);
    await prisma.koxContentStatDaily.upsert({
      where: { brandId_day_vSellerId: { brandId: BRAND_ID, day: dayDate, vSellerId: VS_ID } },
      update: { noteNum: cnt, fetchedAt: new Date() },
      create: {
        brandId: BRAND_ID, day: dayDate, vSellerId: VS_ID, vSellerName: VS_NAME,
        noteNum: cnt, impNum: 0, readFeedNum: 0, engageCnt: 0, followCnt: 0,
        ziranImpCnt: 0, ziranReadCnt: 0, tuiguangImpCnt: 0, tuiguangReadCnt: 0, fetchedAt: new Date(),
      },
    });
  }
  console.log(`=== 合计行完成: ${byDay.size} 天`);
  await prisma.sparkSyncLog.create({ data: { brandId: BRAND_ID, syncType: 'content_note_facts_excel_import', statDate: `${from()}~2026-09-09`, status: 'success', fetched: facts.size, upserted: done, message: `客户Excel发布事实回填 ${facts.size} 篇/${byDay.size} 天 (非基线跳过 ${seen.size - facts.size})` } });
  function from() { const ds = [...byDay.keys()].sort(); return ds[0] ?? ''; }
  await prisma.$disconnect();
  process.exit(0);
})().catch((e) => { logf(`FATAL ${String(e && e.stack ? e.stack : e).slice(0, 300)}`); console.error('FATAL', e.message); process.exit(1); });

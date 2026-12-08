#!/usr/bin/env node
// 品牌通用封面回填: MCC 笔记分析视图 first_file_id -> xhscdn 直链 (由 fill-mdd-covers-api.cjs 推广, 2026-12-08)
// 用法:
//   node fill-brand-covers.cjs --brand=2                      # dry: 拉视图统计, 不写库
//   node fill-brand-covers.cjs --brand=2 --doit               # 写库(分块 UPDATE, 幂等, 只填空封面)
//   node fill-brand-covers.cjs --brand=2 --probe=2021-02-01,2022-01-31   # 仅探测窗口行数(1请求)
//   node fill-brand-covers.cjs --brand=8 --datekey=2026-08-01,2026-12-08 # 追加 date_key(数据范围)遍历, 兜 publish 为 null 的行
// 缺口发布范围自动切 <=330 天窗口逐段拉(视图上限 366); first_file_id 藏 targetList[].linkVos 里
const fs = require('fs'); const path = require('path'); const { createRequire } = require('module');
const BACKEND_DIR = '/opt/saas/backend';
const req = createRequire(path.join(BACKEND_DIR, 'package.json'));
const { PrismaClient } = req('@prisma/client');
for (const l of fs.readFileSync(path.join(BACKEND_DIR, '.env'), 'utf-8').split(/\r?\n/)) { const m = l.match(/^\s*([\w.]+)\s*=\s*"?(.*?)"?\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }
const prisma = new PrismaClient();
if (process.env.MCC_PROXY_URL) { try { const { ProxyAgent, setGlobalDispatcher } = req('undici'); setGlobalDispatcher(new ProxyAgent(process.env.MCC_PROXY_URL.trim())); console.log('[proxy] xhs via', process.env.MCC_PROXY_URL.trim()); } catch (e) { console.log('[proxy] off:', e.message.slice(0, 60)); } }
const MCC = 'https://mcc.xiaohongshu.com';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1';
const argOf = (k, d) => { const eq = process.argv.find((a) => a.startsWith(k + '=')); return eq ? eq.slice(k.length + 1) : d; };
const BRAND = Number(argOf('--brand', '2'));
const DOIT = process.argv.includes('--doit');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mk = (label) => ({ selected: 1, labelValue: label, labelName: label });

function pickDeep(r, code) {
  const list = Array.isArray(r.targetList) ? r.targetList : Array.isArray(r.targetVos) ? r.targetVos : [];
  const all = [];
  for (const t of list) { all.push(t); if (Array.isArray(t.linkVos)) all.push(...t.linkVos); }
  const hit = all.find((t) => t?.targetCode === code);
  return hit ? String(hit.targetValue ?? hit.targetOriginValue ?? '').trim() : '';
}

async function noteDetailList(cookie, body) {
  const res = await fetch(MCC + '/api/vision/mcc_dashboard/target_detail_list', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, 'User-Agent': UA, Origin: MCC, Referer: MCC + '/micro/note-data' }, body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => null);
  if (!j || (j.code !== 0 && j.success !== true)) throw new Error('MCC API ' + res.status + ': ' + JSON.stringify(j).slice(0, 120));
  const vo = j?.data?.detailListVo ?? {};
  return { total: vo.total ?? 0, rows: vo.detailDataList ?? vo.detailVoList ?? [] };
}

const baseTimeDim = () => ({ filterField: 'time_dim', filterFieldName: '时间维度', filterType: 20, selectFilter: { selectType: 10, selectShowType: 0, valueSource: 0, selectLabels: [mk('all_key')] } });
const pubFilter = (a, b) => [baseTimeDim(), { filterField: 'note_publish_date', filterFieldName: '笔记发布日期', filterType: 10, timeFilter: { pattern: 10, timeShowType: 11, disableRange: 1, limitMax: 366, quickDates: [6], values: [a, b] } }];
const dateKeyFilter = (a, b) => [baseTimeDim(), { filterField: 'date_key', filterFieldName: '笔记数据范围', filterType: 10, timeFilter: { pattern: 30, timeShowType: 11, disableRange: 0, limitMax: 366, quickDates: [6, 16, 21, 36, 41, 46, 51], values: [a, b] } }];

async function pullPass(cookie, filter, label, onRow) {
  let pageNo = 1, total = 0, got = 0;
  while (pageNo <= 400) {
    const { total: t, rows } = await noteDetailList(cookie, { viewAlias: 'mcc_assets_creativityContent_noteAnalysisView', chart: 'noteList', dynamicTargets: ['note_id', 'first_file_id'], sorts: [], page: { pageNo, pageSize: 500 }, frontFilterList: filter });
    total = t; got += rows.length;
    for (const r of rows) onRow(pickDeep(r, 'note_id'), pickDeep(r, 'first_file_id'));
    if (got >= total || rows.length < 500) break;
    if (pageNo % 10 === 0) console.log('  [' + label + '] page ' + pageNo + ' got=' + got + '/' + total);
    pageNo++; await sleep(150);
  }
  console.log('[pass ' + label + '] total=' + total + ' pulled=' + got);
  return total;
}

const esc = (s) => String(s).replace(/'/g, "''");
async function flushCovers(pairs) {
  let n = 0;
  for (let i = 0; i < pairs.length; i += 500) {
    const chunk = pairs.slice(i, i + 500);
    const values = chunk.map((p) => "('" + esc(p[0]) + "','" + esc(p[1]) + "')").join(',');
    const sql = 'UPDATE "KoxNote" SET "coverUrl" = v.u FROM (VALUES ' + values + ') AS v(nid, u) WHERE "KoxNote"."noteId" = v.nid AND ("KoxNote"."coverUrl" IS NULL OR "KoxNote"."coverUrl" = \'\')';
    n += await prisma.$executeRawUnsafe(sql);
    if ((i / 500) % 10 === 0) console.log('  flushed ' + (i + chunk.length) + '/' + pairs.length);
  }
  return n;
}

(async () => {
  const probe = argOf('--probe', '');
  const cfg = await prisma.sparkOrgConfig.findUnique({ where: { brandId: BRAND } });
  if (!cfg?.cookie) throw new Error('brand' + BRAND + ' 无 MCC cookie');
  if (probe) {
    const parts = probe.split(',');
    const r = await noteDetailList(cfg.cookie, { viewAlias: 'mcc_assets_creativityContent_noteAnalysisView', chart: 'noteList', dynamicTargets: ['note_id', 'first_file_id'], sorts: [], page: { pageNo: 1, pageSize: 10 }, frontFilterList: pubFilter(parts[0], parts[1]) });
    console.log('PROBE brand' + BRAND + ' window ' + parts[0] + '~' + parts[1] + ': total=' + r.total + ' sampleFid=' + (r.rows.length ? (pickDeep(r.rows[0], 'first_file_id') ? 'yes' : 'no') : '-'));
    await prisma.$disconnect(); return;
  }
  const missingRows = await prisma.koxNote.findMany({ where: { brandId: BRAND, OR: [{ coverUrl: null }, { coverUrl: '' }] }, select: { noteId: true, publishTime: true } });
  const need = new Set(missingRows.map((x) => x.noteId));
  const pubs = missingRows.map((x) => x.publishTime).filter(Boolean).map((d) => d.getTime());
  console.log('brand' + BRAND + ' 缺封面 ' + need.size + ' 篇, 有发布时间的 ' + pubs.length + ' 篇, 范围 ' + (pubs.length ? new Date(Math.min(...pubs)).toISOString().slice(0, 10) : '-') + ' ~ ' + (pubs.length ? new Date(Math.max(...pubs)).toISOString().slice(0, 10) : '-'));
  const coverByNote = new Map();
  const seenFid = new Set();
  const onRow = (noteId, fid) => { if (!noteId) return; if (fid) seenFid.add(noteId); if (fid && need.has(noteId) && !coverByNote.has(noteId)) coverByNote.set(noteId, 'https://sns-img-hw.xhscdn.com/' + fid + '?imageView2/2/w/480/format/jpeg'); };
  if (pubs.length) {
    const DAY = 864e5;
    const start = new Date(Math.min(...pubs) - 5 * DAY);
    const end = new Date();
    const fmt = (d) => d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
    for (let a = start; a < end; a = new Date(a.getTime() + 330 * DAY)) {
      const b = new Date(Math.min(a.getTime() + 330 * DAY, end.getTime()));
      await pullPass(cfg.cookie, pubFilter(fmt(a), fmt(b)), 'pub ' + fmt(a) + '~' + fmt(b), onRow);
    }
  }
  const dk = argOf('--datekey', '');
  if (dk) { const parts = dk.split(','); await pullPass(cfg.cookie, dateKeyFilter(parts[0], parts[1]), 'datekey ' + parts[0] + '~' + parts[1], onRow); }
  const pairs = [...coverByNote.entries()];
  console.log('视图命中缺封面 ' + pairs.length + '/' + need.size + ' (视图内含 fid 的笔记 ' + seenFid.size + ')');
  let flushed = 0;
  if (DOIT && pairs.length) flushed = await flushCovers(pairs);
  else if (pairs.length) console.log('DRY-RUN (加 --doit 写库)');
  const left = await prisma.koxNote.count({ where: { brandId: BRAND, OR: [{ coverUrl: null }, { coverUrl: '' }] } });
  console.log('RESULT brand' + BRAND + ': ' + (DOIT ? 'flushed=' + flushed : 'would-flush=' + pairs.length) + ' 剩余缺封面=' + left);
  await prisma.$disconnect();
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });

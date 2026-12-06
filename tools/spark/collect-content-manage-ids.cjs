#!/usr/bin/env node
// 收集商业内容管理覆盖的笔记 ID（基础账户全量 noteList）→ JSON 文件
const path = require('path');
const fs = require('fs');
const { createRequire } = require('module');
const ROOT = path.resolve(__dirname, '../..');
const backendRequire = createRequire(path.join(ROOT, 'backend', 'noop.js'));
let chromium;
try { ({ chromium } = require('playwright')); } catch {
  const pc = backendRequire('playwright-core');
  const findChromium = () => {
    const bases = [process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'ms-playwright') : null, '/root/.cache/ms-playwright', '/home/deploy/.cache/ms-playwright', path.join(process.env.HOME ?? '', '.cache/ms-playwright')].filter(Boolean);
    for (const base of bases) {
      if (!fs.existsSync(base)) continue;
      const dirs = fs.readdirSync(base).filter((d) => d.startsWith('chromium-')).sort().reverse();
      for (const d of dirs) for (const sub of ['chrome-linux', 'chrome-win64', 'chrome-win']) {
        const exe = path.join(base, d, sub, process.platform === 'win32' ? 'chrome.exe' : 'chrome');
        if (fs.existsSync(exe)) return exe;
      }
    }
    return null;
  };
  const exe = findChromium();
  chromium = { launch: (opts) => pc.chromium.launch({ ...opts, executablePath: exe ?? undefined }) };
}
const { PrismaClient } = backendRequire('@prisma/client');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const TARGET = '特斯拉KOS项目-基础';
const OUT = process.argv[2] || path.join(__dirname, 'covered-note-ids.json');
const PAGE_SIZE = 100;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const prisma = new PrismaClient();
  const cfg = await prisma.sparkOrgConfig.findUnique({ where: { brandId: 6 } });
  const browser = await chromium.launch({ headless: true, args: ['--no-proxy-server', '--disable-blink-features=AutomationControlled'] });
  const ctx = await browser.newContext({ userAgent: UA, locale: 'zh-CN', viewport: { width: 1600, height: 900 } });
  if (cfg?.cookie) await ctx.addCookies(cfg.cookie.split('; ').map((p) => ({ name: p.slice(0, p.indexOf('=')), value: p.slice(p.indexOf('=') + 1), domain: '.xiaohongshu.com', path: '/' })));
  const listPage = await ctx.newPage();
  await listPage.goto('https://partner.xiaohongshu.com/partner/watch-dashboard', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await sleep(6000);
  if (/login/i.test(listPage.url())) { console.error('partner 会话失效'); await browser.close(); process.exit(1); }
  await listPage.goto('https://partner.xiaohongshu.com/partner/subAccount-list', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await sleep(10000);
  await listPage.evaluate(() => document.querySelectorAll('.dm-tour-guide-mark, [class*=tour-guide], [class*=tour-mask], [class*=notice-bar]').forEach((e) => e.remove())).catch(() => {});
  for (const t of ['知道了', '我知道了']) {
    const b = listPage.locator(`text=${t}`).first();
    if (await b.count()) await b.click({ timeout: 1000 }).catch(() => {});
  }
  await sleep(500);
  const rowsLoc = listPage.locator('tbody tr');
  let idx = -1;
  for (let i = 0; i < (await rowsLoc.count()); i++) {
    if ((await rowsLoc.nth(i).innerText().catch(() => '')).includes(TARGET)) { idx = i; break; }
  }
  if (idx < 0) { console.error('未找到目标行'); await browser.close(); process.exit(1); }
  let popup = null;
  for (let attempt = 1; attempt <= 3 && !popup; attempt++) {
    const pp = ctx.waitForEvent('page', { timeout: 25000 }).catch(() => null);
    await rowsLoc.nth(idx).locator('text=跳转').first().click({ timeout: 8000 }).catch(() => {});
    await sleep(3500);
    popup = await pp;
    if (!popup) {
      await rowsLoc.nth(idx).locator('text=跳转').first().hover({ timeout: 4000 }).catch(() => {});
      await sleep(1500);
      const picks = listPage.locator('text="聚光平台"');
      for (let i = 0; i < (await picks.count()); i++) {
        if (await picks.nth(i).isVisible().catch(() => false)) {
          const p2 = ctx.waitForEvent('page', { timeout: 25000 }).catch(() => null);
          await picks.nth(i).click({ timeout: 6000 }).catch(() => {});
          popup = await p2;
          break;
        }
      }
    }
    if (popup) {
      for (let i = 0; i < 12; i++) {
        if (/vSellerId=[0-9a-f]/.test(popup.url())) break;
        await sleep(1500);
      }
      if (/vSellerId=[0-9a-f]/.test(popup.url())) break;
      console.log(`[${attempt}] 落地异常: ${popup.url().slice(0, 80)}`);
      await popup.close().catch(() => {});
      popup = null;
    }
    if (attempt < 3) { console.log(`[${attempt}] 冷却 30s 重试`); await sleep(30000); await listPage.goto('https://partner.xiaohongshu.com/partner/subAccount-list', { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {}); await sleep(9000); }
  }
  if (!popup) { console.error('未进入聚光'); await browser.close(); process.exit(1); }
  const vseller = (popup.url().match(/vSellerId=([0-9a-f]+)/) || [])[1] ?? '';
  console.log('[1] vSellerId=', vseller);
  await popup.goto(`https://ad.xiaohongshu.com/microapp/creativity/inspire?vSellerId=${vseller}`, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
  await sleep(8000);
  await popup.locator('text=创意管理').first().click({ timeout: 6000 }).catch(() => {});
  await sleep(2000);
  await popup.locator('text=商业内容管理').first().click({ timeout: 6000 }).catch(() => {});
  await sleep(9000);
  if (!/商业内容管理/.test(await popup.evaluate(() => document.body.innerText || ''))) { console.error('未进入商业内容管理'); await browser.close(); process.exit(1); }
  console.log('[2] 页面 OK，开始收集 ...');

  const ids = [];
  let pageNum = 1;
  let totalPage = 1;
  for (; pageNum <= 500; pageNum++) {
    const r = await popup
      .evaluate(async ({ vseller, pageNum, pageSize }) => {
        const res = await fetch('https://ad.xiaohongshu.com/api/leona/creative_center/noteList', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
          body: JSON.stringify({ brandUserId: vseller, reportBrandUserId: vseller, noteContentTypeList: [], noteType: 0, spuIdList: [], tagIdList: [], recIdList: [], notePublishTimeStart: '', notePublishTimeEnd: '', fansNumAccumLower: null, fansNumAccumUpper: null, ownOrderNote: false, staffLabelList: [], staffCountry: [], staffProvince: [], staffCity: [], pageNum, pageSize, sortDirect: '', sortColumn: '', noteCustomType: 0 }),
        });
        const j = await res.json().catch(() => null);
        return { ok: j?.code === 0 || j?.success === true, totalPage: j?.data?.totalPage ?? 0, rows: (j?.data?.noteList ?? []).map((n) => String(n.noteId ?? '')) };
      }, { vseller, pageNum, pageSize: PAGE_SIZE })
      .catch(() => ({ ok: false, totalPage: 0, rows: [] }));
    if (!r.ok) { console.log(`page ${pageNum} 失败，跳过`); continue; }
    ids.push(...r.rows.filter(Boolean));
    totalPage = r.totalPage || 1;
    if (pageNum % 40 === 0) console.log(`  ${pageNum}/${totalPage}，累计 ${ids.length}`);
    if (pageNum >= totalPage) break;
    await sleep(500);
  }
  const uniq = [...new Set(ids)];
  fs.writeFileSync(OUT, JSON.stringify({ collectedAt: new Date().toISOString(), count: uniq.length, noteIds: uniq }), 'utf8');
  console.log(`[done] 覆盖笔记 ${uniq.length} 个 → ${OUT}`);
  await browser.close();
  await prisma.$disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });

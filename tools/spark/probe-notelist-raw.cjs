// 一次性诊断 v2：清弹窗+悬浮兜底跳转；抓页面自身 noteList XHR + 手动裸调 + cookie 名单
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const TARGET = '特斯拉KOS项目-基础';
const envPath = path.join(__dirname, '../../backend/.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([\w.]+)\s*=\s*"?([^"\r\n]*)"?\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
const { PrismaClient } = require('@prisma/client');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dismiss = async (pg) => {
  for (const label of ['已读', '我知道了', '暂时忽略']) {
    const btn = pg.getByText(label, { exact: true }).first();
    if (await btn.count().catch(() => 0)) { await btn.click({ timeout: 2000 }).catch(() => {}); await sleep(600); return true; }
  }
  return false;
};

(async () => {
  const prisma = new PrismaClient();
  const cfg = await prisma.sparkOrgConfig.findUnique({ where: { brandId: 6 } });
  await prisma.$disconnect();
  console.log(`[0] partner cookie 更新于 ${cfg.updatedAt?.toISOString()}，长度 ${cfg.cookie?.length || 0}`);
  const names = (cfg.cookie || '').split('; ').map((p) => p.slice(0, p.indexOf('='))).filter(Boolean);
  console.log(`[0] cookie 名单: ${names.join(', ')}`);
  const browser = await chromium.launch({ headless: true, args: ['--no-proxy-server', '--disable-blink-features=AutomationControlled'] });
  const ctx = await browser.newContext({ userAgent: UA, locale: 'zh-CN', viewport: { width: 1600, height: 900 } });
  if (cfg.cookie) await ctx.addCookies(cfg.cookie.split('; ').map((p) => ({ name: p.slice(0, p.indexOf('=')), value: p.slice(p.indexOf('=') + 1), domain: '.xiaohongshu.com', path: '/' })));
  const listPage = await ctx.newPage();
  await listPage.goto('https://partner.xiaohongshu.com/partner/subAccount-list', { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
  await sleep(9000);
  await dismiss(listPage);
  console.log(`[1] 列表页 URL: ${listPage.url()}`);
  const rowsLoc = listPage.locator('[class*=table] tbody tr, .ant-table-tbody tr');
  let idx = -1;
  const rc = await rowsLoc.count().catch(() => 0);
  for (let i = 0; i < rc; i++) {
    if ((await rowsLoc.nth(i).innerText().catch(() => '')).includes(TARGET)) { idx = i; break; }
  }
  console.log(`[1] 列表行 ${rc}，目标行 idx=${idx}`);
  if (idx < 0) {
    await listPage.screenshot({ path: path.join(__dirname, 'state', 'probe-raw-list.png') }).catch(() => {});
    console.log('[1] 未找到目标行，截图 state/probe-raw-list.png');
    await browser.close(); process.exit(1);
  }
  let popup = null;
  for (let attempt = 1; attempt <= 2 && !popup; attempt++) {
    const rowJump = rowsLoc.nth(idx).locator('text=跳转').first();
    const popupPromise = ctx.waitForEvent('page', { timeout: 20000 }).catch(() => null);
    await rowJump.click({ timeout: 6000 }).catch(() => {});
    await sleep(3500);
    popup = await popupPromise;
    if (!popup) {
      for (let i = 0; i < 8 && !/vSellerId=|ad\.xiaohongshu\.com/.test(listPage.url()); i++) await sleep(1500);
      if (/vSellerId=|ad\.xiaohongshu\.com/.test(listPage.url())) {
        popup = await ctx.newPage();
        await popup.goto(listPage.url(), { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
      }
    }
    if (!popup) {
      await rowJump.hover({ timeout: 4000 }).catch(() => {});
      await sleep(1200);
      const picks = listPage.locator('text="聚光平台"');
      for (let i = 0; i < (await picks.count()); i++) {
        if (await picks.nth(i).isVisible().catch(() => false)) {
          const pp2 = ctx.waitForEvent('page', { timeout: 20000 }).catch(() => null);
          await picks.nth(i).click({ timeout: 6000 }).catch(() => {});
          popup = await pp2;
          break;
        }
      }
    }
  }
  if (!popup) {
    await listPage.screenshot({ path: path.join(__dirname, 'state', 'probe-raw-list.png') }).catch(() => {});
    console.log('[1] 跳转失败，截图 state/probe-raw-list.png');
    await browser.close(); process.exit(1);
  }
  for (let i = 0; i < 12 && !/vSellerId=|ad\.xiaohongshu\.com/.test(popup.url()); i++) await sleep(1500);
  const vseller = (popup.url().match(/vSellerId=([0-9a-f]+)/) || [])[1] ?? '';
  console.log(`[2] vSellerId=${vseller}`);
  // 抓页面自身的 noteList XHR
  const pageXhr = [];
  popup.on('response', async (res) => {
    if (res.url().includes('creative_center/noteList')) {
      const t = await res.text().catch(() => '');
      pageXhr.push({ status: res.status(), head: t.slice(0, 250) });
    }
  });
  await popup.goto(`https://ad.xiaohongshu.com/microapp/creativity/inspire?vSellerId=${vseller}`, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
  await sleep(8000);
  await dismiss(popup);
  await popup.locator('text=创意管理').first().click({ timeout: 6000 }).catch(() => {});
  await sleep(2000);
  await dismiss(popup);
  await popup.locator('text=商业内容管理').first().click({ timeout: 6000 }).catch(() => {});
  await sleep(9000);
  await dismiss(popup);
  console.log(`[3] 管理页 URL: ${popup.url()}`);
  const ck = await popup.evaluate(() => document.cookie.split('; ').map((c) => c.split('=')[0]).join(', ')).catch(() => '?');
  console.log(`[3] 页面 cookie 名单: ${ck}`);
  const r = await popup.evaluate(async ({ vseller }) => {
    const res = await fetch('https://ad.xiaohongshu.com/api/leona/creative_center/noteList', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        brandUserId: vseller, reportBrandUserId: vseller,
        noteContentTypeList: [], noteType: 0, spuIdList: [], tagIdList: [], recIdList: [],
        noteDataStartTime: '2026-12-01', noteDataEndTime: '2026-12-01',
        notePublishTimeStart: '2026-11-01', notePublishTimeEnd: '2026-12-06',
        pageNum: 1, pageSize: 10, sortDirect: '', sortColumn: '', noteCustomType: 0,
      }),
    });
    const t = await res.text().catch(() => '');
    return { status: res.status, head: t.slice(0, 400) };
  }, { vseller }).catch((e) => ({ status: -1, head: String(e).slice(0, 200) }));
  console.log(`[4] 手动裸调 day=2026-12-01 HTTP ${r.status}\n    ${r.head}`);
  console.log(`[5] 页面自身 noteList XHR ${pageXhr.length} 个:`);
  for (const x of pageXhr.slice(0, 3)) console.log(`    HTTP ${x.status}: ${x.head}`);
  await popup.screenshot({ path: path.join(__dirname, 'state', 'probe-raw-manage.png') }).catch(() => {});
  await browser.close();
  console.log('[done] 截图 state/probe-raw-manage.png');
})();

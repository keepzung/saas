// b4 组织状态探测：关引导弹窗 → 遍历组织相关入口 → 抓 org API + 截图
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const DIR = __dirname;
const STATE = path.join(DIR, 'state/auth-b4.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ headless: true, args: ['--no-proxy-server'] });
  const ctx = await browser.newContext({
    storageState: fs.existsSync(STATE) ? STATE : undefined,
    viewport: { width: 1440, height: 900 },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    locale: 'zh-CN',
  });
  const page = await ctx.newPage();
  const apiHits = [];
  page.on('response', async (res) => {
    const url = res.url();
    if (!/mcc\.xiaohongshu\.com\/api\//.test(url)) return;
    if (!/org|tenant|account.*list|space/i.test(url)) return;
    try {
      const ct = res.headers()['content-type'] ?? '';
      if (!/json/i.test(ct)) return;
      const body = await res.json();
      apiHits.push({ url: url.slice(0, 140), status: res.status(), sample: JSON.stringify(body).slice(0, 500) });
    } catch {}
  });
  await page.goto('https://mcc.xiaohongshu.com/micro/home', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await sleep(5000);
  // 关引导弹窗
  for (const sel of ['text=跳过', 'text=我知道了', 'text=知道了', '[class*=close]']) {
    const el = page.locator(sel).locator('visible=true').first();
    if (await el.count()) { await el.click({ timeout: 2000 }).catch(() => {}); await sleep(800); break; }
  }
  // 尝试组织管理常见入口
  for (const [label, url] of [
    ['org-manage', 'https://mcc.xiaohongshu.com/micro/org-manage'],
    ['org', 'https://mcc.xiaohongshu.com/micro/org'],
    ['setting', 'https://mcc.xiaohongshu.com/micro/setting'],
    ['account-manage', 'https://mcc.xiaohongshu.com/micro/account-manage'],
  ]) {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    await sleep(3000);
    console.log(`[${label}] -> ${page.url()}`);
  }
  await page.goto('https://mcc.xiaohongshu.com/micro/home', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
  await sleep(3000);
  await page.screenshot({ path: path.join(DIR, 'state', 'b4-after-pop.png'), fullPage: false });
  console.log('===== org-ish API hits =====');
  for (const h of apiHits) console.log(`${h.status} ${h.url}\n   ${h.sample}\n`);
  await browser.close();
})().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });

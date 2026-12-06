// 探索聚光 aurora 笔记报表页：ad.xiaohongshu.com/aurora/ad/datareports-createsimple/note
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, 'state', 'partner-full');
fs.mkdirSync(OUT, { recursive: true });
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const TARGET_URL =
  'https://ad.xiaohongshu.com/aurora/ad/datareports-createsimple/note?vSellerId=65ddbf44275f9b000187a7bb';

(async () => {
  const browser = await chromium.launch({ headless: process.env.HEADLESS !== '0' });
  const ctx = await browser.newContext({
    storageState: path.join(OUT, 'partner-state-latest.json'),
    viewport: { width: 1600, height: 900 },
    userAgent: UA,
    locale: 'zh-CN',
  });
  const page = await ctx.newPage();
  const apiLog = [];
  page.on('request', (req) => {
    const u = req.url();
    if (/\/api\/|aurora\/gateway|report/i.test(u) && req.method() !== 'OPTIONS' && !/static|\.js|\.css|\.png|\.svg|\.woff/.test(u)) {
      apiLog.push({
        url: u.slice(0, 160),
        body: req.postData()?.slice(0, 500) ?? '',
      });
    }
  });

  console.log('[*] 打开笔记报表页 ...');
  try {
    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
  } catch (e) {
    console.log('goto 失败:', e.message.split('\n')[0]);
  }
  await page.waitForTimeout(20000);
  console.log('[*] 落地 URL:', page.url().slice(0, 140));
  console.log('[*] 标题:', await page.title());
  const text = (await page.evaluate(() => document.body.innerText).catch(() => '')).replace(/\s+/g, ' ').slice(0, 700);
  console.log('[*] 页面文本:', text);
  await page.screenshot({ path: path.join(OUT, 'note-report-01.png') });

  // 若跳到登录页则用 partner 会话不可用，提示
  if (/login|passport/i.test(page.url())) {
    console.log('[!] 被重定向到登录——aurora 与 partner 会话不互通，需在 aurora 单独登录');
    await page.screenshot({ path: path.join(OUT, 'note-report-login.png') });
  }

  // 等表格渲染 + 再抓一轮
  await page.waitForTimeout(15000);
  await page.screenshot({ path: path.join(OUT, 'note-report-02.png') });

  console.log('\n===== 捕获的 API 请求 =====');
  const seen = new Set();
  for (const a of apiLog) {
    const key = a.url + a.body.slice(0, 40);
    if (seen.has(key)) continue;
    seen.add(key);
    console.log(`\n${a.url}`);
    if (a.body) console.log('  body:', a.body);
    if (seen.size > 30) break;
  }
  fs.writeFileSync(path.join(OUT, 'aurora-note-report-apis.json'), JSON.stringify(apiLog, null, 1));
  await ctx.storageState({ path: path.join(OUT, 'aurora-state-latest.json') });
  console.log('\n[*] aurora 登录态已存（如已登录）');
  await browser.close();
  process.exit(0);
})();

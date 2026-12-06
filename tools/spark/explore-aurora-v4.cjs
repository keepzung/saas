// aurora 聚光笔记报表探索 v4：落地登录页→自动登录→进报表→抓接口
const { chromium } = require('playwright');
const dns = require('dns');
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, 'state', 'partner-full');
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const ENV = {};
for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m) ENV[m[1]] = m[2];
}
const USER = ENV.SPARK_ACCOUNT_TESLA;
const PASS = ENV.SPARK_PASSWORD_TESLA;
const REPORT_URL =
  'https://ad.xiaohongshu.com/aurora/ad/datareports-createsimple/note?vSellerId=65ddbf44275f9b000187a7bb';

function lookup4(host) {
  return new Promise((res) => {
    dns.lookup(host, { family: 4 }, (e, addr) => res(e ? null : addr));
  });
}

async function gotoRetry(page, url, times = 3) {
  for (let i = 1; i <= times; i += 1) {
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 40000 });
      return true;
    } catch (e) {
      console.log(`  goto ${i} 失败: ${e.message.split('\n')[0]}`);
      await page.waitForTimeout(6000);
    }
  }
  return false;
}

(async () => {
  const rules = [];
  for (const h of ['ad.xiaohongshu.com', 'partner.xiaohongshu.com', 'fe-static.xhscdn.com', 'edith.xiaohongshu.com']) {
    const ip = await lookup4(h);
    if (ip) rules.push(`MAP ${h} ${ip}`);
  }
  const browser = await chromium.launch({
    headless: process.env.HEADLESS !== '0',
    args: [`--host-resolver-rules=${rules.join(', ')}`],
  });
  const ctx = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    userAgent: UA,
    locale: 'zh-CN',
  });
  const page = await ctx.newPage();
  const apiLog = [];
  page.on('request', (req) => {
    const u = req.url();
    if (/\/api\//.test(u) && req.method() !== 'OPTIONS' && !/\.(js|css|png|svg|woff|ico)/.test(u)) {
      apiLog.push({ u: u.slice(0, 150), b: (req.postData() || '').slice(0, 600) });
    }
  });

  console.log('[*] 打开报表页 ...');
  await gotoRetry(page, REPORT_URL);
  await page.waitForTimeout(10000);

  // 登录（此时登录页已渲染，redirectTo 已带在 URL 上）
  const loginForm = await page
    .evaluate(() => /短信登录|账号登录/.test(document.body.innerText))
    .catch(() => false);
  if (loginForm) {
    console.log('[*] 登录页确认，账号登录 tab ...');
    const tab = page.locator('text=账号登录').first();
    if (await tab.count()) {
      await tab.click({ timeout: 4000 }).catch(() => {});
      await page.waitForTimeout(1500);
    }
    const userInput = page
      .locator('input[type="text"], input[placeholder*="账号"], input[placeholder*="邮箱"], input[placeholder*="手机"]')
      .locator('visible=true')
      .first();
    const passInput = page.locator('input[type="password"]').locator('visible=true').first();
    if ((await userInput.count()) && (await passInput.count())) {
      await userInput.fill(USER);
      await passInput.fill(PASS);
      const agree = page.locator('text=我已阅读并同意').first();
      if (await agree.count()) {
        const bx = await agree.boundingBox({ timeout: 2000 }).catch(() => null);
        if (bx) await page.mouse.click(bx.x - 18, bx.y + bx.height / 2);
      }
      await page.screenshot({ path: path.join(OUT, 'juguang-login-filled.png') });
      const btn = page.locator('button:has-text("登 录"), button:has-text("登录")').first();
      if (await btn.count()) await btn.click().catch(() => {});
      else await page.keyboard.press('Enter');
      const dl = Date.now() + 60000;
      while (Date.now() < dl) {
        const still = await page.evaluate(() => /短信登录|账号登录/.test(document.body.innerText)).catch(() => true);
        if (!still) break;
        await page.waitForTimeout(2500);
      }
      console.log('[*] 登录后 URL:', page.url().slice(0, 130));
      await page.screenshot({ path: path.join(OUT, 'juguang-after-login.png') });
    } else {
      console.log('[!] 未找到账密输入框（可能需短信验证码）——截图见 juguang-login-filled.png');
      await page.screenshot({ path: path.join(OUT, 'juguang-login-nofill.png') });
    }
  } else {
    console.log('[*] 未出现登录表单（可能已登录）');
  }

  // 若未自动跳回报表页则手动进
  if (!/datareports-createsimple/.test(page.url())) {
    console.log('[*] 重新进入笔记报表 ...');
    await gotoRetry(page, REPORT_URL);
  }
  await page.waitForTimeout(25000);
  console.log('[*] 最终 URL:', page.url().slice(0, 140));
  console.log('[*] 标题:', await page.title());
  const text = (await page.evaluate(() => document.body.innerText).catch(() => '')).replace(/\s+/g, ' ').slice(0, 900);
  console.log('[*] 页面文本:', text);
  await page.screenshot({ path: path.join(OUT, 'juguang-note-report.png'), fullPage: false });

  console.log('\n===== 数据 API =====');
  const seen = new Set();
  for (const a of apiLog) {
    const key = a.u + a.b.slice(0, 40);
    if (seen.has(key)) continue;
    seen.add(key);
    console.log(`\n${a.u}\n  body: ${a.b}`);
    if (seen.size > 25) break;
  }
  fs.writeFileSync(path.join(OUT, 'juguang-note-apis.json'), JSON.stringify(apiLog, null, 1));
  await ctx.storageState({ path: path.join(OUT, 'aurora-state-latest.json') });
  console.log('\n[*] 聚光登录态已存 aurora-state-latest.json');
  await browser.close();
  process.exit(0);
})();

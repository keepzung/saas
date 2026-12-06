// aurora 笔记报表探索（DNS 强制走系统解析，绕开 Chromium DNS 故障）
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
const HOSTS = ['ad.xiaohongshu.com', 'partner.xiaohongshu.com', 'fe-static.xhscdn.com'];

function lookup4(host) {
  return new Promise((res) => {
    dns.lookup(host, { family: 4 }, (e, addr) => res(e ? null : addr));
  });
}

(async () => {
  const rules = [];
  for (const h of HOSTS) {
    const ip = await lookup4(h);
    console.log(h, '->', ip ?? '解析失败');
    if (ip) rules.push(`MAP ${h} ${ip}`);
  }
  const browser = await chromium.launch({
    headless: true,
    args: [`--host-resolver-rules=${rules.join(', ')}`],
  });
  const ctx = await browser.newContext({
    storageState: path.join(OUT, 'partner-state-latest.json'),
    viewport: { width: 1600, height: 900 },
    userAgent: UA,
    locale: 'zh-CN',
  });
  const page = await ctx.newPage();
  const apis = [];
  page.on('request', (req) => {
    const u = req.url();
    if (/\/api\/|gateway|report/i.test(u) && req.method() !== 'OPTIONS' && !/\.(js|css|png|svg|woff|ico)/.test(u)) {
      apis.push({ u: u.slice(0, 160), b: (req.postData() || '').slice(0, 500) });
    }
  });

  // 聚光登录检测：账号登录 tab 自动登录（同 tesla 账密）
  const loginDetected = await page
    .evaluate(() => /短信登录|账号登录|我已阅读并同意/.test(document.body.innerText))
    .catch(() => false);
  if (loginDetected) {
    console.log('[*] 检测到聚光登录页，自动登录 ...');
    try {
      const tab = page.locator('text=账号登录').first();
      if (await tab.count()) {
        await tab.click({ timeout: 4000 });
        await page.waitForTimeout(1200);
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
        const btn = page.locator('button:has-text("登 录"), button:has-text("登录")').first();
        if (await btn.count()) await btn.click().catch(() => {});
        const dl = Date.now() + 45000;
        while (Date.now() < dl) {
          const stillLogin = await page
            .evaluate(() => /短信登录|账号登录/.test(document.body.innerText))
            .catch(() => true);
          if (!stillLogin) break;
          await page.waitForTimeout(2500);
        }
        console.log('[*] 登录后 URL:', page.url().slice(0, 110));
        await page.goto(
          'https://ad.xiaohongshu.com/aurora/ad/datareports-createsimple/note?vSellerId=65ddbf44275f9b000187a7bb',
          { waitUntil: 'domcontentloaded', timeout: 35000 },
        );
        await page.waitForTimeout(20000);
      } else {
        console.log('[!] 未找到登录输入框（可能需短信验证码）');
      }
    } catch (e) {
      console.log('[!] 登录流程异常:', e.message.split('\n')[0]);
    }
  }

  let ok = false;
  for (let i = 1; i <= 3; i += 1) {
    try {
      console.log(`attempt ${i}`);
      await page.goto(
        'https://ad.xiaohongshu.com/aurora/ad/datareports-createsimple/note?vSellerId=65ddbf44275f9b000187a7bb',
        { waitUntil: 'domcontentloaded', timeout: 35000 },
      );
      ok = true;
      break;
    } catch (e) {
      console.log(' fail:', e.message.split('\n')[0]);
      await page.waitForTimeout(6000);
    }
  }
  if (!ok) {
    console.log('仍失败');
    await browser.close();
    process.exit(1);
  }
  await page.waitForTimeout(24000);
  console.log('URL:', page.url().slice(0, 130));
  console.log('标题:', await page.title());
  console.log('文本:', (await page.evaluate(() => document.body.innerText).catch(() => '')).replace(/\s+/g, ' ').slice(0, 600));
  await page.screenshot({ path: path.join(OUT, 'aurora-note.png'), fullPage: false });
  console.log('apis:', apis.length);
  const seen = new Set();
  for (const a of apis) {
    const k = a.u + a.b.slice(0, 30);
    if (seen.has(k)) continue;
    seen.add(k);
    console.log('\n', a.u);
    if (a.b) console.log(' body:', a.b);
    if (seen.size > 25) break;
  }
  fs.writeFileSync(path.join(OUT, 'aurora-apis.json'), JSON.stringify(apis, null, 1));
  await ctx.storageState({ path: path.join(OUT, 'aurora-state.json') });
  await browser.close();
  process.exit(0);
})();

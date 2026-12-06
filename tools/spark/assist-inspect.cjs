// 探测 MCC 登录安全验证弹窗的真实 DOM（主文档 or iframe）
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');
const ROOT = path.resolve(__dirname, '../..');
const backendRequire = createRequire(path.join(ROOT, 'backend', 'noop.js'));
let pw; try { pw = require('playwright'); } catch { pw = backendRequire('playwright-core'); }
const chromium = pw.chromium;
for (const l of fs.readFileSync(path.join(ROOT, 'backend', '.env'), 'utf8').split(/\r?\n/)) {
  const m = l.match(/^\s*([\w.]+)\s*=\s*"?([^"\r\n]*)"?\s*$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
function resolveChromium() {
  const base = path.join(process.env.HOME || '/root', '.cache/ms-playwright');
  const dirs = fs.readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
  for (const d of dirs)
    for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome'])
      if (fs.existsSync(path.join(base, d, sub))) return path.join(base, d, sub);
  return undefined;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const brandId = Number(process.argv[2] || 2);

(async () => {
  const browser = await chromium.launch({
    headless: false, executablePath: resolveChromium(),
    env: { ...process.env, DISPLAY: ':99' },
    args: ['--no-proxy-server', '--no-sandbox', '--disable-blink-features=AutomationControlled'],
  });
  const ctx = await browser.newContext({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36', locale: 'zh-CN', viewport: { width: 1440, height: 860 } });
  const page = await ctx.newPage();
  await page.goto('https://mcc.xiaohongshu.com/login', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await sleep(6000);
  await page.locator('input[placeholder="邮箱"]').first().fill(process.env[`SPARK_ACCOUNT_B${brandId}`], { timeout: 15000 });
  await page.locator('input[placeholder="密码"]').first().fill(process.env[`SPARK_PASSWORD_B${brandId}`], { timeout: 15000 });
  await page.evaluate(() => { document.querySelectorAll('input[type=checkbox]').forEach((cb) => { if (!cb.checked) cb.click(); }); });
  await sleep(400);
  await page.evaluate(() => { const el = [...document.querySelectorAll('button')].find((b) => (b.innerText || '').replace(/\s+/g, '') === '登录' && /beer-login-btn/.test(b.className)); if (el) el.click(); });
  await sleep(2000);
  let found = false;
  for (let i = 0; i < 12; i++) { await sleep(2000); const t = await page.locator('body').innerText().catch(() => ''); if (/安全验证/.test(t)) { found = true; break; } }
  console.log('captcha shown:', found);
  await sleep(1500);
  console.log('=== frames ===');
  for (const f of page.frames()) {
    try {
      const html = await f.evaluate(() => document.documentElement.outerHTML).catch(() => '');
      const hasCaptcha = /安全验证|请选择|captcha|verify/i.test(html);
      console.log('frame:', f.url().slice(0, 70), 'len=' + html.length, 'captchaHit=' + hasCaptcha);
      if (hasCaptcha) {
        const detail = await f.evaluate(() => {
          const txt = (document.body.innerText || '').replace(/\n/g, '|').slice(0, 300);
          const els = [...document.querySelectorAll('img,canvas,[class*=img],[class*=item],[class*=cell]')].map((el) => { const r = el.getBoundingClientRect(); return { tag: el.tagName, rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], cls: String(el.className).slice(0, 50) }; }).filter((e) => e.rect[2] > 50 && e.rect[3] > 50);
          return { txt, els: els.slice(0, 25) };
        });
        console.log(JSON.stringify(detail, null, 1));
      }
    } catch (e) { console.log('frame err', String(e).slice(0, 60)); }
  }
  await page.screenshot({ path: path.join(__dirname, 'state', 'inspect-captcha.png') });
  await browser.close();
})().catch((e) => { console.error(String(e).slice(0, 300)); process.exit(1); });

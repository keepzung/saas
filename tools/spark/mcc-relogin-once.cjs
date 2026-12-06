#!/usr/bin/env node
// 一次性 mcc 无头重登：凭据 SPARK_ACCOUNT_B{brandId}/SPARK_PASSWORD_B{brandId}（backend/.env）
// 用法: node mcc-relogin-once.cjs <brandId> [...moreBrandIds]
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');
const ROOT = path.resolve(__dirname, '../..');
const backendRequire = createRequire(path.join(ROOT, 'backend', 'noop.js'));
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = backendRequire('playwright-core')); }
const { PrismaClient } = backendRequire('@prisma/client');

const envPath = path.join(ROOT, 'backend', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([\w.]+)\s*=\s*"?([^"\r\n]*)"?\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
function resolveChromium() {
  if (process.env.CHROME_BIN && fs.existsSync(process.env.CHROME_BIN)) return process.env.CHROME_BIN;
  try {
    const base = path.join(process.env.HOME || '/root', '.cache/ms-playwright');
    const dirs = fs.readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
    for (const d of dirs) {
      for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
        const p = path.join(base, d, sub);
        if (fs.existsSync(p)) return p;
      }
    }
  } catch {}
  return undefined;
}
const CHROMIUM_BIN = resolveChromium();
const LOG_DIR = path.join(ROOT, 'tools/spark/state');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const prisma = new PrismaClient();

async function reloginMcc(brandId) {
  const ACCOUNT = process.env[`SPARK_ACCOUNT_B${brandId}`];
  const PASSWORD = process.env[`SPARK_PASSWORD_B${brandId}`];
  if (!ACCOUNT || !PASSWORD) return { ok: false, note: `缺 SPARK_ACCOUNT_B${brandId}/SPARK_PASSWORD_B${brandId}` };
  const browser = await chromium.launch({ headless: process.env.HEADLESS === '1', executablePath: CHROMIUM_BIN, args: ['--no-proxy-server', '--no-sandbox', '--disable-blink-features=AutomationControlled', '--disable-gpu'] });
  try {
    const ctx = await browser.newContext({ userAgent: UA, locale: 'zh-CN', viewport: { width: 1440, height: 860 } });
    const page = await ctx.newPage();
    await page.goto('https://mcc.xiaohongshu.com/login', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await sleep(10000);
    let lastDebug = '';
    for (let round = 0; round < 3; round++) {
      await page.locator('input[placeholder="邮箱"]').first().fill(ACCOUNT, { timeout: 15000 });
      await page.locator('input[placeholder="密码"]').first().fill(PASSWORD, { timeout: 15000 });
      await sleep(300);
      await page.locator('text=我已阅读并同意').first().click({ timeout: 5000 }).catch(() => {});
      await page.evaluate(() => {
        document.querySelectorAll('input[type="checkbox"]').forEach((cb) => { if (!cb.checked) cb.click(); });
      });
      await sleep(400);
      const cbs = page.locator('input[type="checkbox"]');
      const dbg = `round${round + 1} 邮箱=${(await page.locator('input[placeholder="邮箱"]').first().inputValue().catch(() => '?')).slice(0, 4)}*** 勾选=${await cbs.nth(0).isChecked().catch(() => '?')}/${await cbs.nth(1).isChecked().catch(() => '?')}`;
      console.log(`[brand${brandId}] ${dbg}`);
      // 只点表单提交按钮「登 录」（顶部导航的「登录」链接是 a/button 但不提交表单）
      // 用 JS click 绕过 playwright actionability 检查（按钮被遮挡时 locator.click 会永远等待）+ 密码框回车兜底
      await page.evaluate(() => {
        const el = [...document.querySelectorAll('button')].find((b) => (b.innerText || '').replace(/\s+/g, '') === '登录' && /beer-login-btn/.test(b.className));
        if (el) el.click();
      }).catch(() => {});
      await sleep(1500);
      await page.locator('input[placeholder="密码"]').first().press('Enter').catch(() => {});
      for (let i = 0; i < 8; i++) {
        await sleep(3000);
        if (!/login|passport/i.test(page.url())) {
          const stateJson = await ctx.storageState();
          const cookieStr = (stateJson.cookies ?? []).filter((c) => /xiaohongshu\.com$/.test(c.domain)).map((c) => `${c.name}=${c.value}`).join('; ');
          return { ok: !!cookieStr, cookie: cookieStr, note: cookieStr ? 'mcc 无头重登成功' : 'mcc 重登成功但未取到 cookie' };
        }
        const bodyText = await page.locator('body').innerText().catch(() => '');
        const errHit = bodyText.match(/密码错误|账号或密码|账号不存在|已被冻结|没有权限|权限不足|未开通/);
        if (errHit) return { ok: false, note: `mcc 登录被拒: ${errHit[0]}` };
        if (/拖动滑块|滑块验证|安全验证/.test(bodyText)) {
          await page.screenshot({ path: path.join(LOG_DIR, `mcc-relogin-b${brandId}-captcha.png`).replace(/\\/g, '/'), fullPage: false }).catch(() => {});
          return { ok: false, note: 'mcc 登录出现滑块/安全验证 → need_manual_login' };
        }
      }
    }
    await page.screenshot({ path: path.join(LOG_DIR, `mcc-relogin-b${brandId}-timeout.png`).replace(/\\/g, '/'), fullPage: false }).catch(() => {});
    const bodyText = await page.locator('body').innerText().catch(() => '');
    return { ok: false, note: `mcc 重登等待超时; ${lastDebug}; 页面片段: ${bodyText.replace(/\s+/g, ' ').slice(0, 120)}` };
  } finally {
    await browser.close().catch(() => {});
  }
}

(async () => {
  const brandIds = process.argv.slice(2).map(Number).filter(Boolean);
  if (!brandIds.length) { console.error('用法: node mcc-relogin-once.cjs <brandId>...'); process.exit(1); }
  for (const brandId of brandIds) {
    let r;
    try { r = await reloginMcc(brandId); } catch (e) { r = { ok: false, note: `error: ${String(e).slice(0, 100)}` }; }
    console.log(`[brand${brandId}] ${r.ok ? 'OK' : 'FAIL'}: ${r.note}`);
    if (r.ok && r.cookie) {
      await prisma.sparkOrgConfig.update({ where: { brandId }, data: { cookie: r.cookie, lastSyncAt: new Date() } }).catch((e) => console.log(`  db update err: ${e.message}`));
      await prisma.sparkSyncLog.create({ data: { brandId, syncType: 'keepalive', statDate: new Date().toISOString().slice(0, 10), status: 'success', message: `manual relogin ok: ${r.note}` } }).catch(() => {});
    } else {
      await prisma.sparkSyncLog.create({ data: { brandId, syncType: 'keepalive', statDate: new Date().toISOString().slice(0, 10), status: 'failed', message: `manual relogin failed: ${r.note}` } }).catch(() => {});
    }
  }
  await prisma.$disconnect();
})();

#!/usr/bin/env node
// partner 引导登录（特斯拉 brand6，partner.xiaohongshu.com 非 MCC）：
//   本地有头浏览器 → 自动填 PARTNER_LOGIN_USER/PASS（backend/.env）→ 人工完成滑块
//   → cookie 写入 DATABASE_URL 指向的库（写生产库配合 SSH 隧道）
// 用法:
//   HEADLESS=0 DATABASE_URL=postgresql://... node partner-login-once.cjs
// 流程: 打开 partner/watch-dashboard → 检测登录页 → 账密自动填充 → 等人工过滑块（≤12 分钟）
//   → storageState 存 state/partner-state-latest.json → cookie 串 upsert sparkOrgConfig
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');
const ROOT = path.resolve(__dirname, '../..');
const backendRequire = createRequire(path.join(ROOT, 'backend', 'noop.js'));
const { PrismaClient } = backendRequire('@prisma/client');
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = backendRequire('playwright-core')); }

const envPath = path.join(ROOT, 'backend', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([\w.]+)\s*=\s*"?([^"\r\n]*)"?\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const BRAND_ID = Number(process.env.BRAND_ID || 6);
const ORG_CODE = process.env.PARTNER_ORG_CODE || 'partner-agent-leyun-7883';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const prisma = new PrismaClient();
  const browser = await chromium.launch({ headless: process.env.HEADLESS === '1', args: ['--no-proxy-server', '--disable-blink-features=AutomationControlled'] });
  const ctx = await browser.newContext({ userAgent: UA, locale: 'zh-CN', viewport: { width: 1600, height: 900 } });
  const page = await ctx.newPage();
  console.log('[partner] 打开 partner.xiaohongshu.com watch-dashboard ...');
  await page.goto('https://partner.xiaohongshu.com/partner/watch-dashboard', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await sleep(6000);
  if (!/login|signin/i.test(page.url())) {
    console.log('[partner] 现有会话已可用，无需登录');
  } else {
    const ACCOUNT = process.env.PARTNER_LOGIN_USER;
    const PASSWORD = process.env.PARTNER_LOGIN_PASS;
    if (!ACCOUNT || !PASSWORD) { console.error('[fail] 缺 PARTNER_LOGIN_USER/PASS（backend/.env）'); process.exit(1); }
    try {
      const tab = page.locator('text=/账号登录/').first();
      if (await tab.isVisible({ timeout: 3000 }).catch(() => false)) { await tab.click(); await sleep(600); }
      await page.locator('input[type="text"], input[placeholder*="账号"], input[placeholder*="邮箱"]').first().fill(ACCOUNT, { timeout: 8000 });
      await page.locator('input[type="password"]').first().fill(PASSWORD, { timeout: 8000 });
      await sleep(300);
      await page.locator('button:has-text("登 录"), button:has-text("登录")').first().click();
      console.log('[partner] 已提交账密，请在窗口完成滑块/验证（最长等 12 分钟）...');
    } catch (e) {
      console.log('[partner] 自动填充失败，请在窗口人工登录:', String(e).slice(0, 80));
    }
    let ok = false;
    for (let i = 0; i < 240; i++) {
      await sleep(3000);
      if (!/login|signin/i.test(page.url())) { ok = true; break; }
      if (i % 10 === 9) console.log(`[partner] 等待人工登录... (${(i + 1) * 3}s) url=${page.url().slice(0, 60)}`);
    }
    if (!ok) { console.error('[fail] 12 分钟内未完成登录'); await browser.close(); process.exit(1); }
  }
  console.log(`[partner] 登录成功 (${page.url().slice(0, 60)})，抓取 cookie...`);
  await sleep(3000);
  const state = await ctx.storageState();
  fs.mkdirSync(path.join(__dirname, 'state'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, 'state', 'partner-state-latest.json'), JSON.stringify(state));
  const cookieStr = (state.cookies ?? []).filter((c) => /xiaohongshu\.com$/.test(c.domain)).map((c) => `${c.name}=${c.value}`).join('; ');
  if (!cookieStr) { console.error('[fail] 未抓到 cookie'); await browser.close(); process.exit(1); }
  await prisma.sparkOrgConfig.upsert({
    where: { brandId: BRAND_ID },
    update: { cookie: cookieStr, lastSyncAt: new Date() },
    create: { brandId: BRAND_ID, orgCode: ORG_CODE, channel: 'partner', active: true, cookie: cookieStr, remark: 'partner guided login' },
  });
  console.log(`[brand${BRAND_ID}] partner cookie 已写入 (${cookieStr.length} chars) ✓`);
  await browser.close();
  await prisma.$disconnect();
  console.log('=== 引导登录完成 ===');
})().catch((e) => { console.error('[fail]', e.message); process.exit(1); });

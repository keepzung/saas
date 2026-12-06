#!/usr/bin/env node
// 抓取 Morgandada(brand5) KOS 账号的小红书头像：xhs 登录态访问用户主页 → og:image / DOM avatar
// 用法: node fetch-mdd-avatars.cjs   （输出 tools/spark/state/mdd-avatars.json + 下载到 state/mdd-avatars/*.jpg）
// 凭据源: auth-tesla2.json（xhs web 登录态）；数据库更新由 push-mdd-avatars.cjs 完成（读本脚本 JSON）
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');
const backendRequire = createRequire(path.join(__dirname, '../../backend', 'package.json'));
const { PrismaClient } = backendRequire('@prisma/client');
let chromium;
try { ({ chromium } = require(path.join(__dirname, 'node_modules', 'playwright'))); } catch { ({ chromium } = backendRequire('playwright-core')); }

const STATE_DIR = process.env.STATE_DIR || path.join(__dirname, 'state');
const OUT_JSON = path.join(STATE_DIR, 'mdd-avatars.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
// 服务器 ms-playwright 只有完整版 chromium（headless_shell 缺失），自动探测可执行文件
function resolveChromium() {
  if (process.env.CHROME_BIN && fs.existsSync(process.env.CHROME_BIN)) return process.env.CHROME_BIN;
  try {
    const base = path.join(process.env.HOME || '/root', '.cache/ms-playwright');
    const dirs = fs.readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
    for (const d of dirs) {
      for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
        const pp = path.join(base, d, sub);
        if (fs.existsSync(pp)) return pp;
      }
    }
  } catch {}
  return undefined;
}
const p = new PrismaClient();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const accs = await p.kosAccount.findMany({
    where: { brandId: 5, authorUrl: { contains: 'xiaohongshu.com/user/profile' } },
    select: { id: true, nickname: true, authorUrl: true },
  });
  console.log(`待抓取账号: ${accs.length}`);
  const browser = await chromium.launch({ headless: true, executablePath: resolveChromium(), args: ['--no-proxy-server', '--no-sandbox', '--disable-blink-features=AutomationControlled', '--disable-gpu'] });
  const ctx = await browser.newContext({ userAgent: UA, locale: 'zh-CN', viewport: { width: 1280, height: 800 } });
  const stateFile = process.env.XHS_STATE
    ? path.join(STATE_DIR, process.env.XHS_STATE)
    : path.join(STATE_DIR, 'auth-tesla2.json');
  if (fs.existsSync(stateFile)) {
    const st = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    await ctx.addCookies((st.cookies ?? []).map((c) => ({ name: c.name, value: c.value, domain: c.domain, path: c.path || '/' })));
  }
  const page = await ctx.newPage();
  const results = [];
  for (const a of accs) {
    const uid = (a.authorUrl.match(/\/profile\/([0-9a-f]+)$/) || [])[1];
    if (!uid) continue;
    let avatar = null;
    try {
      const res = await page.goto(a.authorUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await sleep(2500);
      if (/login|passport/i.test(page.url())) {
        console.log(`SKIP ${a.nickname}（跳登录，登录态无效）`);
        results.push({ id: a.id, nickname: a.nickname, uid, avatar: null });
        continue;
      }
      const url1 = await page.evaluate(() => {
        const img = document.querySelector('img.user-image, img.author-avatar, .user-avatar img, .avatar img, .user-image img');
        return img?.src ?? null;
      });
      if (url1 && /sns-avatar|sns-img/.test(url1)) avatar = url1;
      console.log(`${avatar ? 'OK ' : 'MISS'} ${a.nickname} ${page.url().slice(0, 60)} http=${res?.status()}`);
    } catch (e) {
      console.log(`ERR ${a.nickname}: ${String(e).slice(0, 80)}`);
    }
    results.push({ id: a.id, nickname: a.nickname, uid, avatar });
    await sleep(1500 + Math.floor(Math.random() * 1500));
  }
  fs.writeFileSync(OUT_JSON, JSON.stringify(results, null, 1));
  const hit = results.filter((r) => r.avatar).length;
  console.log(`DONE: ${hit}/${results.length} 抓到头像 → ${OUT_JSON}`);
  await browser.close();
  await p.$disconnect();
})().catch((e) => { console.error('FATAL', e.message); process.exit(1); });

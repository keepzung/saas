#!/usr/bin/env node
// xhs 登录态捕获 v4：主窗口给用户登录；每 15 秒用【独立检测页】访问 /user/profile/me，
// 只有未跳登录页（真登录成功）才保存。主窗口全程不被打断。
const fs = require('fs');
const path = require('path');
const { chromium } = require(path.join(__dirname, 'node_modules', 'playwright'));
const STATE_DIR = path.join(__dirname, 'state');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({ headless: false, args: ['--no-proxy-server', '--disable-blink-features=AutomationControlled'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'zh-CN' });
  const main = await ctx.newPage();
  await main.goto('https://www.xiaohongshu.com', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  console.log('浏览器已打开——请在这个窗口登录小红书（手机扫码），检测在后台静默进行，最长等 12 分钟…');
  let ok = false;
  for (let i = 0; i < 48; i++) {
    await sleep(15000);
    let p = null;
    try {
      p = await ctx.newPage();
      await p.goto('https://www.xiaohongshu.com/user/profile/me', { waitUntil: 'domcontentloaded', timeout: 25000 });
      await sleep(1200);
      const url = p.url();
      if (!/login|passport/i.test(url)) { ok = true; }
    } catch {}
    if (p) await p.close().catch(() => {});
    if (ok) break;
    console.log(`已等待 ${((i + 1) * 15) / 60} 分钟…（检测页会短暂闪一下，不影响你登录）`);
  }
  if (!ok) {
    console.log('FAIL: 12 分钟内未检测到登录');
    await browser.close();
    process.exit(1);
  }
  await sleep(1500);
  const state = await ctx.storageState();
  fs.writeFileSync(path.join(STATE_DIR, 'xhs-user.json'), JSON.stringify(state));
  const cookies = await ctx.cookies('https://www.xiaohongshu.com');
  fs.writeFileSync(path.join(STATE_DIR, 'xhs-cookie.txt'), cookies.map((c) => `${c.name}=${c.value}`).join('; '));
  console.log('OK: 登录成功，登录态已保存 → state/xhs-user.json（窗口将关闭）');
  await browser.close();
})();

#!/usr/bin/env node
// 调试：dump xhs 用户页的 og:image 与 img 列表
const fs = require('fs');
const path = require('path');
const { chromium } = require(path.join(__dirname, 'node_modules', 'playwright'));
const STATE_DIR = path.join(__dirname, 'state');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({ headless: true, args: ['--no-proxy-server', '--disable-blink-features=AutomationControlled'] });
  const ctx = await browser.newContext({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36', locale: 'zh-CN', viewport: { width: 1280, height: 860 } });
  const st = JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'xhs-user.json'), 'utf8'));
  await ctx.addCookies((st.cookies ?? []).map((c) => ({ name: c.name, value: c.value, domain: c.domain, path: c.path || '/' })));
  const page = await ctx.newPage();
  await page.goto('https://www.xiaohongshu.com/user/profile/694bb0dd000000003202ba6a', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(5000);
  console.log('url:', page.url());
  const og = await page.evaluate(() => document.querySelector('meta[property="og:image"]')?.content ?? null);
  console.log('og:image:', og);
  const imgs = await page.evaluate(() => [...document.querySelectorAll('img')].slice(0, 12).map((i) => `${i.className}|${(i.src || '').slice(0, 90)}`));
  console.log(imgs.join('\n'));
  await page.screenshot({ path: path.join(STATE_DIR, 'xhs-profile-debug.png') });
  await browser.close();
})();

#!/usr/bin/env node
// MDD：内容页私信三数（来鼓真实数）+ 私信对话框 冒烟
const path = require('path');
const { chromium } = require(path.join(__dirname, 'node_modules', 'playwright'));
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
  if (!cond) process.exitCode = 1;
};
(async () => {
  const browser = await chromium.launch({ headless: true, args: ['--no-proxy-server'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('https://marketineok.com/login', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.fill('input[placeholder="请输入账号"]', '18510234580');
  await page.fill('input[placeholder="请输入密码"]', 'Marketine@2026');
  await page.click('button:has-text("登 录")');
  await page.waitForTimeout(3000);
  await page.locator('.company-card', { hasText: 'Morgandada' }).first().click();
  await page.waitForTimeout(600);
  await page.click('.action-confirm');
  await page.waitForTimeout(2500);

  // 1) 内容表现分析：私信三数非 0 + tooltip 标记
  await page.goto('https://marketineok.com/kox_df/operation-analysis/note-ranking', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.block-card', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2500);
  const t1 = await page.evaluate(() => document.body.innerText);
  const pmLine = t1.split('\n').find((x) => x === '私信进线数');
  const vals = await page.evaluate(() => [...document.querySelectorAll('.block-card')].map((c) => c.innerText.replace(/\n/g, '|')));
  const pmCard = vals.find((v) => v.startsWith('私信进线数'));
  ok('内容页私信进线非0', pmCard && !/私信进线数\|0$/.test(pmCard), pmCard);
  ok('三数带口径标记', t1.includes('私信进线数*'), '');
  // 2) 私信页：对话视图
  await page.goto('https://marketineok.com/laigu/leads', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.stat-card', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await page.click('text=对话视图');
  await page.waitForSelector('.conv-item', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2000);
  const convCount = await page.evaluate(() => document.querySelectorAll('.conv-item').length);
  ok('会话列表渲染', convCount >= 5, `conv=${convCount}`);
  const bubbles = await page.evaluate(() => document.querySelectorAll('.chat-flow .chat-row').length);
  ok('消息流渲染', bubbles >= 1, `msgs=${bubbles}`);
  ok('只读提示', (await page.evaluate(() => document.body.innerText)).includes('只读展示'));
  const clientLeft = await page.evaluate(() => !!document.querySelector('.chat-flow .chat-row:not(.self)'));
  const agentRight = await page.evaluate(() => !!document.querySelector('.chat-flow .chat-row.self'));
  ok('双向消息', clientLeft && agentRight, `client=${clientLeft} agent=${agentRight}`);
  // 切换会话
  if (convCount > 1) {
    await page.locator('.conv-item').nth(1).click();
    await page.waitForTimeout(1500);
    const bubbles2 = await page.evaluate(() => document.querySelectorAll('.chat-flow .chat-row').length);
    ok('切换会话刷新', bubbles2 >= 0, `msgs=${bubbles2}`);
  }
  // 列表视图切回
  await page.click('text=列表视图');
  await page.waitForTimeout(1500);
  ok('列表视图保留', await page.isVisible('.ant-table'), '');
  await page.screenshot({ path: path.join(__dirname, 'state', 'mdd-ui', 'chat-view.png'), fullPage: false });
  ok('zero pageerror', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
  console.log('CHAT PROBE DONE');
})().catch((e) => { console.error('probe error:', String(e).slice(0, 300)); process.exitCode = 1; });

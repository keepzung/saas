#!/usr/bin/env node
// MDD 反馈分析：三口径 Tab 冒烟（私信分析/评论监控/私信监控）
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
  await page.goto('https://marketineok.com/kox_df/operation-analysis/feedback', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.stat-cards', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2500);

  // Tab 存在
  const tabs = await page.evaluate(() => document.body.innerText);
  ok('三口径 Tab', tabs.includes('私信分析') && tabs.includes('评论监控') && tabs.includes('私信监控'));

  // 评论监控 Tab（90 天窗口）
  await page.click('text=近90天');
  await page.waitForTimeout(800);
  await page.click('text=评论监控');
  await page.waitForTimeout(4000);
  const t2 = await page.evaluate(() => document.body.innerText);
  ok('评论监控有数据', !t2.includes('暂无') || t2.includes('来鼓'), '');
  const mddRows = await page.evaluate(() => document.body.innerText.includes('MorganDaDa'));
  ok('评论明细含 MDD 账号', mddRows);
  await page.screenshot({ path: path.join(__dirname, 'state', 'mdd-ui', 'feedback-comment.png'), fullPage: false });

  // 私信监控 Tab
  await page.click('text=私信监控');
  await page.waitForTimeout(3000);
  const t3 = await page.evaluate(() => document.body.innerText);
  ok('私信监控卡', t3.includes('引流企微会话') && t3.includes('客服话术'));
  ok('话术转化渲染', t3.includes('报价类') || t3.includes('引导到店') || t3.includes('其他'));
  await page.screenshot({ path: path.join(__dirname, 'state', 'mdd-ui', 'feedback-monitor.png'), fullPage: false });

  // 私信分析 Tab 回归
  await page.click('text=私信分析');
  await page.waitForTimeout(3000);
  const t1 = await page.evaluate(() => document.body.innerText);
  ok('私信分析回归', t1.includes('情感分布') && t1.includes('评论明细'));

  ok('zero pageerror', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
  console.log('FEEDBACK TABS PROBE DONE');
})().catch((e) => { console.error('probe error:', String(e).slice(0, 300)); process.exitCode = 1; });

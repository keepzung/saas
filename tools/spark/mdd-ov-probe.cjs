// MDD 运营总览（客户看板版）冒烟
const path = require('path');
const fs = require('fs');
const { chromium } = require(path.join(__dirname, 'node_modules', 'playwright'));
const SHOT = path.join(__dirname, 'state', 'mdd-ui');
fs.mkdirSync(SHOT, { recursive: true });
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
  if (!cond) process.exitCode = 1;
};
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => { errors.push(String(e)); console.log('ERRSTACK:', (e.stack || String(e)).slice(0, 400)); });
  const nav = async (url) => {
    for (let i = 0; i < 3; i++) {
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
        return;
      } catch (e) {
        console.log(`nav retry ${i + 1}: ${String(e).slice(0, 80)}`);
        await page.waitForTimeout(3000);
      }
    }
    throw new Error(`nav fail: ${url}`);
  };
  try {
    await nav('https://marketineok.com/login');
  } catch (e) {
    console.error('probe error:', String(e).slice(0, 200));
    await browser.close();
    process.exit(1);
  }
  await page.fill('input[placeholder="请输入账号"]', '18510234580');
  await page.fill('input[placeholder="请输入密码"]', 'Marketine@2026');
  await page.click('button:has-text("登 录")');
  await page.waitForTimeout(3000);
  console.log('after login url:', page.url());
  await page.locator('.company-card', { hasText: 'Morgandada' }).first().click();
  await page.waitForTimeout(600);
  await page.click('.action-confirm');
  await page.waitForTimeout(2500);
  console.log('brand =', await page.evaluate(() => localStorage.getItem('current_brand_id')));

  await nav('https://marketineok.com/kox_df/operation-analysis/overview');
  await page.waitForSelector('.hero-card', { timeout: 25000 }).catch(() => console.log('hero-card 等待超时'));
  await page.waitForTimeout(2500);
  console.log('overview url:', page.url());
  await page.screenshot({ path: path.join(SHOT, 'ov-debug.png') });
  const t = await page.evaluate(() => document.body.innerText);
  ok('hero 大盘标题', t.includes('运营大盘数据与核心漏斗') && t.includes('数据统计口径'));
  ok('hero 5 卡', t.includes('运营账号数') && t.includes('产出内容数') && t.includes('总阅读/播放量') && t.includes('总费用消耗(元)') && t.includes('全部线索/留资数'));
  ok('hero 副标', t.includes('爆文数:') && t.includes('转化成本:') && t.includes('门店/代理商:'));
  ok('三 Tab', t.includes('内容发布&互动') && t.includes('线索转化') && t.includes('投放效率'));
  ok('无直播 Tab', !t.includes('直播运营'));
  ok('旧块已删净', !t.includes('账号总览') && !t.includes('内容运营表现') && !t.includes('高频词云'));
  const blocks = await page.evaluate(() => document.querySelectorAll('.mblock').length);
  ok('指标块渲染', blocks >= 9, `blocks=${blocks}`);
  const deltas = await page.evaluate(() => document.querySelectorAll('.mb-delta').length);
  ok('环比箭头渲染', deltas >= 5, `deltas=${deltas}`);
  ok('AI 简报条', t.includes('AI分析') && t.includes('智能运营简报'));
  ok('双趋势 pill', t.includes('运营趋势') && t.includes('投放趋势') && t.includes('私信进线') && t.includes('消耗'));
  ok('底部双榜', t.includes('账号排行') && t.includes('热门内容'));
  await page.screenshot({ path: path.join(SHOT, 'overview.png'), fullPage: true });

  ok('zero pageerror', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
  console.log('CLIENT OV PROBE DONE');
})().catch((e) => { console.error('probe error:', e); process.exitCode = 1; });

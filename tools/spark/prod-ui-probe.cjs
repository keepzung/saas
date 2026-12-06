const path = require('path');
const { chromium } = require(path.resolve(__dirname, 'node_modules', 'playwright'));
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
  if (!cond) process.exitCode = 1;
};
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('https://marketineok.com/login', { waitUntil: 'networkidle' });
  await page.fill('input[placeholder="请输入账号"]', '18510234580');
  await page.fill('input[placeholder="请输入密码"]', 'Marketine@2026');
  await page.click('button:has-text("登 录")');
  await page.waitForTimeout(2500);
  const card = page.locator('.company-card', { hasText: '东风奕境' }).first();
  await card.click(); await page.waitForTimeout(600);
  await page.click('.action-confirm'); await page.waitForTimeout(2500);
  console.log('brand =', await page.evaluate(() => localStorage.getItem('current_brand_id')));

  await page.goto('https://marketineok.com/content-pro/workbench', { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  const sider = await page.evaluate(() => {
    const s = document.querySelector('.sider');
    const nav = document.querySelector('.side-nav');
    const items = s ? s.querySelectorAll('.ant-menu-submenu, .ant-menu-item') : [];
    return { count: items.length, text: (s?.innerText || '').replace(/\n/g, '|'), bg: nav ? getComputedStyle(nav).backgroundColor : '' };
  });
  ok('prod factory sider restored', sider.count >= 9, `count=${sider.count}`);
  ok('prod sider dark bg', sider.bg === 'rgb(15, 23, 42)', `bg=${sider.bg}`);
  ok('prod sider menu groups', sider.text.includes('内容管理') && sider.text.includes('内容工厂Pro'), sider.text.slice(0, 120));

  await page.goto('https://marketineok.com/kox_df/operation-analysis/overview', { waitUntil: 'networkidle' });
  await page.waitForTimeout(3000);
  const koxText = await page.evaluate(() => (document.querySelector('.sider')?.innerText || '').replace(/\n/g, '|'));
  ok('prod kox no factory cat', !koxText.includes('内容工厂Pro'), koxText.slice(0, 100));

  await page.goto('https://marketineok.com/kox_df/operation-analysis/dealer-ranking', { waitUntil: 'networkidle' });
  await page.waitForTimeout(3000);
  ok('prod dealer mode toggle', await page.isVisible('text=实时聚合') && await page.isVisible('text=考核快照'));
  ok('prod dealer quota badge/tabbar', await page.isVisible('.wt-quota'), await page.evaluate(() => document.querySelector('.wt-quota')?.innerText ?? ''));

  ok('zero pageerror', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
  console.log('PROD UI PROBE DONE');
})().catch((e) => { console.error('probe error:', e); process.exitCode = 1; });
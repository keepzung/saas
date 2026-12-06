const path = require('path');
const { chromium } = require(path.resolve(__dirname, 'node_modules', 'playwright'));
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.on('pageerror', (e) => console.log('PAGEERROR:', String(e).slice(0, 300)));
  page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE-ERR:', m.text().slice(0, 200)); });
  await page.goto('http://localhost:5173/login', { waitUntil: 'networkidle' });
  await page.fill('input[placeholder="请输入账号"]', '18600104701');
  await page.fill('input[placeholder="请输入密码"]', 'yoyo0508');
  await page.click('button:has-text("登 录")');
  await page.waitForTimeout(2200);
  const card = page.locator('.company-card', { hasText: '东风奕境' }).first();
  await card.click(); await page.waitForTimeout(500);
  await page.click('.action-confirm'); await page.waitForTimeout(2000);
  console.log('brand =', await page.evaluate(() => localStorage.getItem('current_brand_id')));

  await page.goto('http://localhost:5173/content-pro/workbench', { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  const siderHtml = await page.evaluate(() => {
    const sider = document.querySelector('.sider');
    if (!sider) return 'NO .sider';
    const menu = sider.querySelector('.ant-menu');
    const items = sider.querySelectorAll('.ant-menu-item, .ant-menu-submenu');
    return JSON.stringify({
      siderClass: sider.className,
      siderW: sider.getBoundingClientRect().width,
      hasMenu: !!menu,
      itemCount: items.length,
      siderText: (sider.innerText || '').replace(/\n/g, '|').slice(0, 200),
      siderBg: getComputedStyle(sider).backgroundColor,
    });
  });
  console.log('factory tab sider:', siderHtml);

  await page.goto('http://localhost:5173/kox_df/operation-analysis/overview', { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  const sider2 = await page.evaluate(() => {
    const sider = document.querySelector('.sider');
    const items = sider ? sider.querySelectorAll('.ant-menu-item, .ant-menu-submenu') : [];
    return JSON.stringify({ itemCount: items.length, text: sider ? (sider.innerText || '').replace(/\n/g, '|').slice(0, 150) : 'NO SIDER' });
  });
  console.log('kox tab sider:', sider2);

  // moduleTree 原始数据
  const tree = await page.evaluate(() => {
    const raw = localStorage.getItem('moduleTree') || localStorage.getItem('module_tree');
    return raw ? raw.slice(0, 200) : 'not in localStorage (pinia store)';
  });
  console.log('moduleTree storage:', tree);
  await browser.close();
})().catch((e) => console.error('probe error:', e));
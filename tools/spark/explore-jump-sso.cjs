// 捕获子账户列表「跳转」的 SSO 机制：popup URL / 跳转 API
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, 'state', 'partner-full');
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({
    storageState: path.join(OUT, 'partner-state-latest.json'),
    viewport: { width: 1600, height: 900 },
    userAgent: UA,
    locale: 'zh-CN',
  });
  const page = await ctx.newPage();
  const apiLog = [];
  page.on('request', (req) => {
    const u = req.url().replace('https://partner.xiaohongshu.com', '');
    if (/partner\.xiaohongshu\.com\/api/.test(u) && /jump|redirect|sso|ticket|token|url/i.test(u)) {
      apiLog.push(`REQ ${req.method()} ${u.slice(0, 130)}\n     ${(req.postData() || '').slice(0, 400)}`);
    }
  });

  await page.goto('https://partner.xiaohongshu.com/partner/subAccount-list', {
    waitUntil: 'domcontentloaded',
    timeout: 45000,
  });
  await page.waitForTimeout(16000);

  // 点击第一行「跳转」，捕获 popup（先移除新手引导遮罩 + 公告弹窗）
  for (const btnText of ['知道了', '我知道了', '关闭', '不再提示']) {
    const b = page.locator(`text=${btnText}`).first();
    if (await b.count()) await b.click({ timeout: 1500 }).catch(() => {});
  }
  await page
    .evaluate(() => {
      document
        .querySelectorAll(
          '.dm-tour-guide-mark, [class*=tour-guide], [class*=tour-mask], .d-modal-mask, .d-modal, [class*=notice-bar], [class*=NoticeBar]',
        )
        .forEach((e) => e.remove());
    })
    .catch(() => {});
  await page.waitForTimeout(1000);
  const popupPromise = ctx.waitForEvent('page', { timeout: 25000 }).catch(() => null);
  const jumpBtn = page.locator('text=跳转').first();
  if (!(await jumpBtn.count())) {
    console.log('未找到跳转按钮');
    await browser.close();
    process.exit(1);
  }
  // 记录点击前已发出的相关 API
  await jumpBtn.click({ timeout: 5000 });
  const popup = await popupPromise;
  await page.waitForTimeout(8000);

  if (popup) {
    console.log('[popup] URL:', popup.url().slice(0, 200));
    await popup.waitForTimeout(12000).catch(() => {});
    console.log('[popup] 最终 URL:', popup.url().slice(0, 200));
    console.log('[popup] 标题:', await popup.title().catch(() => ''));
    const ptext = (await popup.evaluate(() => document.body.innerText).catch(() => '')).replace(/\s+/g, ' ').slice(0, 500);
    console.log('[popup] 文本:', ptext);
    await popup.screenshot({ path: path.join(OUT, 'jump-popup.png') });
    await ctx.storageState({ path: path.join(OUT, 'post-jump-state.json') });
  } else {
    console.log('[*] 无 popup（跳转可能在同页/被拦截）');
    // 检查是否有新 API 返回了 URL
  }

  console.log('\n===== 跳转相关 API =====');
  for (const line of apiLog.slice(0, 15)) console.log(line);
  await browser.close();
  process.exit(0);
})();

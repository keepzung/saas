#!/usr/bin/env node
// 半自动登录「素材推送拉取源」账号（李璐/zhangyiwen@1510ad.com）：
// 与 assist-login.cjs 同款流程（Xvfb 有头 + 六宫格验证码人工/AI 远程作答），
// 差异：①全新 context 不注入 SparkOrgConfig cookie（避免自动登录成原账号）
//      ②成功 cookie 写入 PartnerPushConfig(brandId) 而非 SparkOrgConfig
//      ③账密走命令行参数或 PARTNER_PUSH_* 环境变量
// 用法：node assist-login-push-source.cjs <brandId> [account] [password]
// 验证码作答：state/push-src-b{id}-captcha.png + -meta.json → 写 -answer.json（cells=[0,3] 六宫格索引）
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

const ROOT = path.resolve(__dirname, '../..');
const BACKEND = path.join(ROOT, 'backend');
const backendRequire = createRequire(path.join(BACKEND, 'noop.js'));
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = backendRequire('playwright-core')); }
const { PrismaClient } = backendRequire('@prisma/client');
const prisma = new PrismaClient();

const envPath = path.join(BACKEND, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([\w.]+)\s*=\s*"?([^"\r\n]*)"?\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

const brandId = Number(process.argv[2] || 6);
const ACCOUNT = process.argv[3] || process.env.PARTNER_PUSH_USER;
const PASSWORD = process.argv[4] || process.env.PARTNER_PUSH_PASS;
if (!brandId || !ACCOUNT || !PASSWORD) {
  console.error('用法: node assist-login-push-source.cjs <brandId> [account] [password]');
  process.exit(2);
}

const TAG = `push-src-b${brandId}`;
const DIR = path.join(__dirname, 'state');
fs.mkdirSync(DIR, { recursive: true });
const F = {
  shot: path.join(DIR, `${TAG}-captcha.png`),
  meta: path.join(DIR, `${TAG}-meta.json`),
  answer: path.join(DIR, `${TAG}-answer.json`),
  result: path.join(DIR, `${TAG}-result.json`),
  page: path.join(DIR, `${TAG}-page.png`),
};
for (const k of ['meta', 'answer', 'result']) { try { fs.unlinkSync(F[k]); } catch {} }

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowIso = () => new Date().toISOString();
const log = (s) => console.log(`[${nowIso()}] ${s}`);

function resolveChromium() {
  if (process.env.CHROME_BIN && fs.existsSync(process.env.CHROME_BIN)) return process.env.CHROME_BIN;
  try {
    const base = path.join(process.env.HOME || '/root', '.cache/ms-playwright');
    const dirs = fs.readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
    for (const d of dirs)
      for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome'])
        if (fs.existsSync(path.join(base, d, sub))) return path.join(base, d, sub);
  } catch {}
  return undefined;
}

let xvfbProc = null;
function ensureXvfb() {
  if (process.env.DISPLAY) return process.env.DISPLAY;
  try { process.kill(0, 0); } catch {}
  const { execSync } = require('child_process');
  try { execSync('pgrep -x Xvfb'); } catch {
    const { spawn } = require('child_process');
    xvfbProc = spawn('Xvfb', [':99', '-screen', '0', '1440x860x24'], { stdio: 'ignore', detached: true });
    xvfbProc.on('exit', () => { xvfbProc = null; });
  }
  return ':99';
}

async function waitAnswer(timeoutMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (fs.existsSync(F.answer)) {
      try {
        const j = JSON.parse(fs.readFileSync(F.answer, 'utf8'));
        if (j && (Array.isArray(j.click_xy) || Array.isArray(j.cells))) return j;
      } catch {}
    }
    await sleep(1000);
  }
  return null;
}

(async () => {
  const CHROMIUM_BIN = resolveChromium();
  const browser = await chromium.launch({
    headless: false,
    executablePath: CHROMIUM_BIN,
    env: { ...process.env, DISPLAY: ensureXvfb() },
    args: ['--no-proxy-server', '--no-sandbox', '--disable-blink-features=AutomationControlled', '--disable-gpu'],
  });
  try {
    const ctx = await browser.newContext({ userAgent: UA, locale: 'zh-CN', viewport: { width: 1440, height: 860 } });
    const page = await ctx.newPage();

    await page.goto('https://partner.xiaohongshu.com/partner/watch-dashboard', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await sleep(6000);
    if (/login|signin/i.test(page.url())) {
      await page.locator('input[placeholder="请输入邮箱"]').first().fill(ACCOUNT, { timeout: 15000 });
      await page.locator('input[placeholder="请输入密码"]').first().fill(PASSWORD, { timeout: 15000 });
      await sleep(300);
      await page.evaluate(() => {
        document.querySelectorAll('input[type="checkbox"]').forEach((cb) => { if (!cb.checked) cb.click(); });
      });
      await sleep(400);
      await page.locator('button:has-text("登 录"), button:has-text("登录")').first().click();
    }
    log('登录表单已提交，开始监测验证/结果 ...');

    let captchaRounds = 0;
    for (let round = 0; round < 40; round++) {
      const url = page.url();
      if (!/login|signin|passport/i.test(url)) {
        const stateJson = await ctx.storageState();
        const cookieStr = (stateJson.cookies ?? []).filter((c) => /xiaohongshu\.com$/.test(c.domain)).map((c) => `${c.name}=${c.value}`).join('; ');
        if (cookieStr) {
          await prisma.partnerPushConfig.upsert({
            where: { brandId },
            create: { brandId, cookie: cookieStr, email: ACCOUNT, active: true, remark: '素材推送拉取源(李璐)' },
            update: { cookie: cookieStr, email: ACCOUNT, lastSyncAt: new Date(), lastError: null },
          }).catch((e) => log(`cookie 写库失败: ${e.message}`));
          const out = { ok: true, brandId, cookie_len: cookieStr.length, note: `登录成功（经 ${captchaRounds} 轮验证码）` };
          fs.writeFileSync(F.result, JSON.stringify(out));
          log(JSON.stringify(out));
          return;
        }
      }
      const bodyText = await page.locator('body').innerText().catch(() => '');
      const errHit = bodyText.match(/密码错误|账号或密码|账号不存在|已被冻结|没有权限|权限不足|未开通/);
      if (errHit) {
        await page.screenshot({ path: F.page }).catch(() => {});
        const out = { ok: false, brandId, note: `登录被拒: ${errHit[0]}` };
        fs.writeFileSync(F.result, JSON.stringify(out));
        log(JSON.stringify(out));
        return;
      }
      if (/安全验证|拖动滑块|滑块验证/.test(bodyText)) {
        captchaRounds += 1;
        log(`检测到安全验证（第 ${captchaRounds} 轮），截图等待答案 ...`);
        await sleep(1800);
        try { fs.unlinkSync(F.answer); } catch {}
        await page.screenshot({ path: F.shot, fullPage: false });
        let capInfo = { cells: [], topic: '', hasVerifyBtn: false };
        for (let probe = 0; probe < 6 && !capInfo.cells.length; probe++) {
          await sleep(1500);
          capInfo = await page.evaluate(() => {
            const cells = [];
            for (const im of document.querySelectorAll('img[class*="xhsCaptcha_grid-item__img"]')) {
              const r = im.getBoundingClientRect();
              if (r.width > 40 && r.height > 40) {
                cells.push({ rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], src: (im.src || '').slice(0, 120) });
              }
            }
            cells.sort((a, b) => {
              const ay = a.rect[1], by = b.rect[1];
              if (Math.abs(ay - by) > 40) return ay - by;
              return a.rect[0] - b.rect[0];
            });
            const bodyTxt = document.body.innerText || '';
            const topic = (bodyTxt.match(/请选择最符合描述的[^\n]*\n+([^\n]+)/) || [])[1] || '';
            return { cells, topic: topic.trim(), hasVerifyBtn: !![...document.querySelectorAll('button')].find((b) => (b.innerText || '').trim() === '验证') };
          }).catch(() => ({ cells: [], topic: '', hasVerifyBtn: false }));
        }
        const promptMatch = bodyText.match(/请选择[^\n\r]{0,60}/);
        fs.writeFileSync(F.meta, JSON.stringify({
          at: Date.now(), round: captchaRounds, brandId,
          viewport: [1440, 860],
          prompt: promptMatch ? promptMatch[0] : '',
          topic: capInfo.topic,
          cells: capInfo.cells.map((c) => c.rect),
          body_sample: bodyText.replace(/\s+/g, ' ').slice(0, 200),
        }, null, 2));
        const ans = await waitAnswer(240000);
        if (!ans) { log('240s 无答案，刷新重试'); continue; }
        let pts = [];
        if (Array.isArray(ans.cells) && ans.cells.length) {
          pts = ans.cells.map((i) => {
            const c = capInfo.cells[i];
            return c ? [c.rect[0] + c.rect[2] / 2, c.rect[1] + c.rect[3] / 2] : null;
          }).filter(Boolean);
        } else if (Array.isArray(ans.click_xy)) {
          pts = ans.click_xy;
        }
        log(`收到答案: ${JSON.stringify(pts)}`);
        for (const [x, y] of pts) {
          await page.mouse.click(Number(x), Number(y));
          await sleep(350 + Math.random() * 350);
        }
        await sleep(500);
        await page.evaluate(() => {
          const el = [...document.querySelectorAll('button')].find((b) => (b.innerText || '').trim() === '验证');
          if (el) el.click();
        }).catch(() => {});
        await sleep(3500);
        // partner：验证通过后回到登录表单，需再提交一次登录
        for (let w = 0; w < 8; w++) {
          await sleep(1000);
          const t2 = await page.locator('body').innerText().catch(() => '');
          if (!/安全验证/.test(t2)) break;
        }
        await page.locator('button:has-text("登 录"), button:has-text("登录")').first().click({ timeout: 5000 }).catch(() => {});
        await sleep(1500);
        await page.locator('input[placeholder="请输入密码"]').first().press('Enter').catch(() => {});
        continue;
      }
      await sleep(2000);
    }
    await page.screenshot({ path: F.page }).catch(() => {});
    const out = { ok: false, brandId, note: `等待超时（经 ${captchaRounds} 轮验证码未成功），终态截图 ${TAG}-page.png` };
    fs.writeFileSync(F.result, JSON.stringify(out));
    log(JSON.stringify(out));
  } finally {
    await browser.close().catch(() => {});
    await prisma.$disconnect().catch(() => {});
  }
})().catch(async (e) => {
  const out = { ok: false, brandId, note: `脚本异常: ${String(e).slice(0, 200)}` };
  try { fs.writeFileSync(F.result, JSON.stringify(out)); } catch {}
  console.error(String(e));
  await prisma.$disconnect().catch(() => {});
  process.exit(1);
});

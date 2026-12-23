#!/usr/bin/env node
// 商业内容管理同步器（brandId=6）：partner → 只跳「特斯拉KOS项目-基础」聚光 → 创意→创意管理→商业内容管理
// API: POST /api/leona/creative_center/noteList  {brandUserId, noteType:0, pageNum, pageSize, noteDataStartTime/EndTime}
// 行字段：noteTitle/noteId/noteLink/notePublishTime(真实)/noteImageUrl(封面)/authorName/isRtbAdver/noteData{impNum,readFeedNum,engageCnt,...}
// 用途：KoxNote 回填真实标题/封面/发布时间/作者/链接（占位与空值优先，不覆盖已有真实值）
// 用法: node sync-juguang-content.cjs [--dry-run]   HEADLESS=0 人工辅助
const path = require('path');
const fs = require('fs');
const { createRequire } = require('module');

const ROOT = path.resolve(__dirname, '../..');
const backendRequire = createRequire(path.join(ROOT, 'backend', 'noop.js'));
const { PrismaClient } = backendRequire('@prisma/client');
let chromium;
try { ({ chromium } = require('playwright')); } catch {
  const pc = backendRequire('playwright-core');
  const findChromium = () => {
    const bases = [process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'ms-playwright') : null, '/root/.cache/ms-playwright', '/home/deploy/.cache/ms-playwright', path.join(process.env.HOME ?? '', '.cache/ms-playwright')].filter(Boolean);
    for (const base of bases) {
      if (!fs.existsSync(base)) continue;
      const dirs = fs.readdirSync(base).filter((d) => d.startsWith('chromium-')).sort().reverse();
      for (const d of dirs) for (const sub of ['chrome-linux64', 'chrome-linux', 'chrome-win64', 'chrome-win']) {
        const exe = path.join(base, d, sub, process.platform === 'win32' ? 'chrome.exe' : 'chrome');
        if (fs.existsSync(exe)) return exe;
      }
    }
    return null;
  };
  const exe = findChromium();
  chromium = { launch: (opts) => pc.chromium.launch({ ...opts, executablePath: exe ?? undefined }) };
}

const BRAND_ID = 6;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const TARGET = process.env.JG_TARGET || '特斯拉KOS项目-基础';
const STATE_FILE = path.join(__dirname, 'state', 'partner-state-latest.json');
// 与 sync-juguang.cjs 一致：加载 backend/.env（PARTNER_LOGIN_USER/PASS 自动重登用）
const envPath = path.join(__dirname, '../../backend/.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([\w.]+)\s*=\s*"?([^"\r\n]*)"?\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
const PLACEHOLDER_TITLES = new Set(['(乐允投放笔记)', '(聚光投放笔记)', '(无标题)']);
// 规则分类器（懒加载 backend 编译产物；不可用时新建笔记不分类，由回填脚本兜底）
let classifyNote = null;
const PAGE_SIZE = Number(process.env.JG_PAGE_SIZE || 100);
const MAX_PAGES = Number(process.env.JG_MAX_PAGES || 600);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 清理聚光/合作平台全屏公告或引导弹窗（如 2026-12-03 00:59 弹出的「新版 KOS 焕新升级」公告遮罩会拦截左侧菜单点击）
const dismissAdModals = async (pg) => {
  const labels = ['已读', '我知道了', '知道了', '暂时忽略', '不再提示'];
  for (let round = 0; round < 4; round++) {
    let closed = false;
    for (const label of labels) {
      const btn = pg.getByText(label, { exact: true }).locator('visible=true').first();
      if (await btn.count().catch(() => 0)) {
        await btn.click({ timeout: 3000 }).catch(() => {});
        console.log(`[modal] 点击公告弹窗按钮: ${label}`);
        await sleep(800);
        closed = true;
        break;
      }
    }
    if (!closed) {
      const xBtn = pg.locator('.d-modal-close, .ant-modal-close, [class*=modal] [class*=close], [role=dialog] [aria-label*="close" i]').locator('visible=true').first();
      if (await xBtn.count().catch(() => 0)) {
        await xBtn.click({ timeout: 3000 }).catch(() => {});
        console.log('[modal] 点击弹窗关闭图标');
        await sleep(800);
        closed = true;
      }
    }
    if (!closed) break;
  }
  await pg.evaluate(() => {
    document.querySelectorAll('.dm-tour-guide-mark, [class*=tour-guide], [class*=tour-mask], [class*=notice-bar]').forEach((e) => e.remove());
  }).catch(() => {});
};

(async () => {
  const prisma = new PrismaClient();
  const cfg = await prisma.sparkOrgConfig.findUnique({ where: { brandId: BRAND_ID } });
  const browser = await chromium.launch({ headless: process.env.HEADLESS !== '0', args: ['--proxy-server=http://127.0.0.1:13128', '--disable-blink-features=AutomationControlled'] });
  const mkCtx = async (cookieStr) => {
    const ctx = await browser.newContext({ userAgent: UA, locale: 'zh-CN', viewport: { width: 1600, height: 900 } });
    if (cookieStr) {
      await ctx.addCookies(cookieStr.split('; ').map((p) => ({ name: p.slice(0, p.indexOf('=')), value: p.slice(p.indexOf('=') + 1), domain: '.xiaohongshu.com', path: '/' })));
    }
    return ctx;
  };
  const loginPartner = async (ctx2) => {
    const page = await ctx2.newPage();
    await page.goto('https://partner.xiaohongshu.com/partner/watch-dashboard', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await sleep(6000);
    if (!/login|signin/i.test(page.url())) return { ok: true, page };
    if (process.env.NO_RELOGIN) {
      console.log('[login] NO_RELOGIN=1，禁止账密自动重登（登录只允许人工例程）');
      return { ok: false, page };
    }
    console.log('[login] partner 会话失效，账密自动重登 ...');
    const ACCOUNT = process.env.PARTNER_LOGIN_USER;
    const PASSWORD = process.env.PARTNER_LOGIN_PASS;
    if (!ACCOUNT || !PASSWORD) { console.log('[login] 缺 PARTNER_LOGIN_USER/PASS'); return { ok: false, page }; }
    try {
      const tab = page.locator('text=/账号登录/').first();
      if (await tab.isVisible({ timeout: 3000 }).catch(() => false)) { await tab.click(); await sleep(600); }
      await page.locator('input[type="text"], input[placeholder*="账号"], input[placeholder*="邮箱"]').first().fill(ACCOUNT, { timeout: 8000 });
      await page.locator('input[type="password"]').first().fill(PASSWORD, { timeout: 8000 });
      await sleep(300);
      await page.locator('button:has-text("登 录"), button:has-text("登录")').first().click();
    } catch (e) {
      console.log('[login] 自动填充失败（可能滑块）:', String(e).slice(0, 80));
    }
    for (let i = 0; i < 200; i++) {
      await sleep(3000);
      if (!/login|signin/i.test(page.url())) {
        fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
        fs.writeFileSync(STATE_FILE, JSON.stringify(await ctx2.storageState()), 'utf8');
        const state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
        const cookieStr = (state.cookies ?? []).filter((c) => /xiaohongshu\.com$/.test(c.domain)).map((c) => `${c.name}=${c.value}`).join('; ');
        if (cookieStr) await prisma.sparkOrgConfig.update({ where: { brandId: BRAND_ID }, data: { cookie: cookieStr } });
        console.log('[login] 重登成功，cookie 已热更 DB');
        return { ok: true, page };
      }
      if (i % 8 === 7) console.log('[login] 等待登录中...');
    }
    return { ok: false, page };
  };

  let ctx = await mkCtx(cfg?.cookie);
  let lp = await loginPartner(ctx);
  if (!lp.ok && fs.existsSync(STATE_FILE)) {
    await ctx.close().catch(() => {});
    ctx = await browser.newContext({ storageState: STATE_FILE, userAgent: UA, locale: 'zh-CN', viewport: { width: 1600, height: 900 } });
    lp = await loginPartner(ctx);
  }
  if (!lp.ok) { console.error('partner 会话不可用：HEADLESS=0 人工登录一次后重跑'); await browser.close(); process.exit(1); }
  const listPage = lp.page;
  // 平台跳转可能弹 confirm（Playwright 默认 dismiss 会取消跳转）：所有页面统一自动接受
  const dialogAccept = (pg) => pg.on('dialog', (d) => d.accept().catch(() => {}));
  dialogAccept(listPage);
  ctx.on('page', (pg) => dialogAccept(pg));
  await listPage.goto('https://partner.xiaohongshu.com/partner/subAccount-list', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await sleep(10000);
  await listPage.evaluate(() => document.querySelectorAll('.dm-tour-guide-mark, [class*=tour-guide], [class*=tour-mask], [class*=notice-bar]').forEach((e) => e.remove())).catch(() => {});
  for (const t of ['知道了', '我知道了']) {
    const b = listPage.locator(`text=${t}`).first();
    if (await b.count()) await b.click({ timeout: 1000 }).catch(() => {});
  }
  await sleep(500);
  const rowsLoc = listPage.locator('tbody tr');

  // ── stat-daily 模式：12 子账户×逐日「商业内容管理」合计行（运营总览内容指标权威口径）──
  if (process.argv.includes('--stat-daily')) {
    const sIdx = process.argv.indexOf('--start');
    const eIdx = process.argv.indexOf('--end');
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
    const sEnd = eIdx > -1 ? process.argv[eIdx + 1] : new Date(new Date(`${today}T00:00:00Z`).getTime() - 86400000 + 8 * 3600000).toISOString().slice(0, 10);
    const sStart = sIdx > -1 ? process.argv[sIdx + 1] : new Date(new Date(`${sEnd}T00:00:00Z`).getTime() - 29 * 86400000 + 8 * 3600000).toISOString().slice(0, 10);
    const statDays = [];
    for (let d = sStart, g = 0; d <= sEnd && g++ < 200; d = new Date(new Date(`${d}T00:00:00Z`).getTime() + 86400000 + 8 * 3600000).toISOString().slice(0, 10)) statDays.push(d);
    // 发布窗口：只采集「窗口内发布的员工笔记」的逐日表现（区域数据分析时段发布口径）
    // 平台 notePublishTimeEnd 为截断语义（不含当日）——缺省 End=今天，保证数据日当天发布的笔记可采
    // 回填显式传 --pub-start/--pub-end；缺省 Start=滚动近 PUB_WINDOW_DAYS 天（每日 cron 用）
    const pubStartIdx = process.argv.indexOf('--pub-start');
    const pubEndIdx = process.argv.indexOf('--pub-end');
    const PUB_DAYS = Number(process.env.PUB_WINDOW_DAYS || 35);
    const todayStr = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
    const pubStart = pubStartIdx > -1 ? process.argv[pubStartIdx + 1] : new Date(new Date(`${todayStr}T00:00:00Z`).getTime() - PUB_DAYS * 86400000 + 8 * 3600000).toISOString().slice(0, 10);
    const pubEnd = pubEndIdx > -1 ? process.argv[pubEndIdx + 1] : todayStr;
    console.log(`[stat-daily] 区间 ${sStart} ~ ${sEnd}（${statDays.length} 天）；发布窗口 ${pubStart} ~ ${pubEnd}`);
    const F = (x) => { const n = Number(x); return Number.isFinite(n) ? Math.round(n) : 0; };
    const parsePubS = (s) => {
      if (!s) return null;
      const d = new Date(String(s).replace(' ', 'T') + '+08:00');
      return Number.isNaN(d.getTime()) ? null : d;
    };

    const enumerateAll = async () => {
      const out = [];
      for (let pg2 = 0; pg2 < 6; pg2++) {
        const rc = await rowsLoc.count();
        for (let i = 0; i < rc; i++) {
          const txt = (await rowsLoc.nth(i).innerText().catch(() => '')).replace(/\s+/g, ' ');
          const idm = txt.match(/([0-9a-f]{24})/);
          if (idm && /特斯拉/.test(txt) && !/官号/.test(txt)) out.push({ name: txt.split(' ')[0].slice(0, 30), id: idm[1], status: /冻结/.test(txt) ? 'frozen' : 'active' });
        }
        const nextBtn = listPage.locator('[class*=pagination] [class*=next], li[class*=next], button[class*=next]').locator('visible=true').first();
        if (!(await nextBtn.count())) break;
        const disabled = await nextBtn.evaluate((el) => el.className.includes('disabled') || el.getAttribute('disabled') !== null).catch(() => true);
        if (disabled) break;
        await nextBtn.click({ timeout: 5000 }).catch(() => {});
        await sleep(5000);
      }
      const seen = new Set();
      return out.filter((a) => (seen.has(a.id) ? false : (seen.add(a.id), true)));
    };
    const backToList = async () => {
      await listPage.goto('https://partner.xiaohongshu.com/partner/subAccount-list', { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
      await sleep(9000);
      await listPage.evaluate(() => document.querySelectorAll('.dm-tour-guide-mark, [class*=tour-guide], [class*=tour-mask], [class*=notice-bar]').forEach((e) => e.remove())).catch(() => {});
    };

    const accounts = await enumerateAll();
await backToList();
    console.log(`[stat-daily] 子账户 ${accounts.length} 个（active ${accounts.filter((a) => a.status === 'active').length}）`);
    const upserts = [];
    let okAcc = 0;
    const JG_T = process.env.JG_TARGET;
    for (const acc of accounts.filter((a) => a.status === 'active' && (!JG_T || a.name.includes(JG_T)))) {
      // 跳转子账户聚光（与 sync-juguang.cjs ensureJump 同款：popup → 同页兜底 → hover「聚光平台」菜单兜底）
      let popup2 = null;
      for (let attempt = 1; attempt <= 3 && !popup2; attempt++) {
        let rowIdx = -1;
        for (let pg2 = 0; pg2 < 6 && rowIdx < 0; pg2++) {
          const rc = await rowsLoc.count();
          for (let i = 0; i < rc; i++) {
            if ((await rowsLoc.nth(i).innerText().catch(() => '')).includes(acc.id)) { rowIdx = i; break; }
          }
          if (rowIdx < 0) {
            const nextBtn = listPage.locator('[class*=pagination] [class*=next], li[class*=next], button[class*=next]').locator('visible=true').first();
            const disabled = await nextBtn.evaluate((el) => el.className.includes('disabled') || el.getAttribute('disabled') !== null).catch(() => true);
            if (disabled || !(await nextBtn.count())) break;
            await nextBtn.click({ timeout: 5000 }).catch(() => {});
            await sleep(5000);
          }
        }
        if (rowIdx < 0) { console.log(`[${acc.name}] 列表中未找到，跳过`); break; }
        const rowJump = rowsLoc.nth(rowIdx).locator('text=跳转').first();
        const popupPromise = ctx.waitForEvent('page', { timeout: 25000 }).catch(() => null);
        await rowJump.click({ timeout: 8000 }).catch(() => {});
        await sleep(3500);
        popup2 = await popupPromise;
        // 同页兜底：跳转不弹新窗、当前页直接进聚光——新开页复用会话并立即恢复子账户列表
        if (!popup2) {
          for (let i = 0; i < 8; i++) {
            if (/vSellerId=|ad\.xiaohongshu\.com/.test(listPage.url())) break;
            await sleep(1500);
          }
          if (/vSellerId=|ad\.xiaohongshu\.com/.test(listPage.url())) {
            const landed = listPage.url();
            popup2 = await ctx.newPage();
            await popup2.goto(landed, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
            await sleep(6000);
            listPage
              .goto('https://partner.xiaohongshu.com/partner/subAccount-list', { waitUntil: 'domcontentloaded', timeout: 45000 })
              .catch(() => {});
            await sleep(9000);
            await listPage.evaluate(() => document.querySelectorAll('.dm-tour-guide-mark, [class*=tour-guide], [class*=tour-mask], [class*=notice-bar]').forEach((e) => e.remove())).catch(() => {});
          }
        }
        // hover 兜底：行内悬浮「聚光平台」菜单项
        if (!popup2) {
          await rowJump.hover({ timeout: 4000 }).catch(() => {});
          await sleep(1200);
          const picks = listPage.locator('text="聚光平台"');
          for (let i = 0; i < (await picks.count()); i++) {
            if (await picks.nth(i).isVisible().catch(() => false)) {
              const pp2 = ctx.waitForEvent('page', { timeout: 25000 }).catch(() => null);
              await picks.nth(i).click({ timeout: 6000 }).catch(() => {});
              popup2 = await pp2;
              break;
            }
          }
        }
        if (popup2) {
          // 等 SSO 链路完成：URL 到聚光域且加载稳定（中断会丢账户会话）
          for (let i = 0; i < 12; i++) {
            if (/vSellerId=|ad\.xiaohongshu\.com/.test(popup2.url())) break;
            await sleep(1500);
          }
          if (/vSellerId=|ad\.xiaohongshu\.com/.test(popup2.url())) {
            await popup2.waitForLoadState('domcontentloaded', { timeout: 30000 }).catch(() => {});
            await sleep(6000);
            break;
          }
          console.log(`[${acc.name}] popup 落地异常: ${popup2.url().slice(0, 90)}`);
          await popup2.close().catch(() => {});
          popup2 = null;
        }
        if (attempt < 3) {
          console.log(`[${acc.name}] 第 ${attempt} 次跳转失败，20s 后重试 ...`);
          await sleep(20000);
          await backToList();
        }
      }
      if (!popup2) { console.log(`[${acc.name}] 未进入聚光，跳过`); await backToList(); continue; }
      const vseller = (popup2.url().match(/vSellerId=([0-9a-f]+)/) || [])[1] || acc.id;

      let onManage = false;
      for (let mg = 1; mg <= 2 && !onManage; mg++) {
        await popup2.goto(`https://ad.xiaohongshu.com/microapp/creativity/inspire?vSellerId=${vseller}`, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
        await sleep(7000);
        await dismissAdModals(popup2);
        await popup2.locator('text=创意管理').first().click({ timeout: 6000 }).catch(() => {});
        await sleep(2000);
        await dismissAdModals(popup2);
        await popup2.locator('text=商业内容管理').first().click({ timeout: 6000 }).catch(() => {});
        await sleep(8000);
        onManage = await popup2.evaluate(() => /商业内容管理/.test(document.body.innerText || '')).catch(() => false);
      }
      if (!onManage) { console.log(`[${acc.name}] 未进入商业内容管理，跳过`); await popup2.close().catch(() => {}); await backToList(); continue; }

      const statCall = async (day) =>
        popup2.evaluate(async ({ vseller, day, pageNum, pageSize, pubStart, pubEnd }) => {
          const res = await fetch('https://ad.xiaohongshu.com/api/leona/creative_center/noteList', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({
              brandUserId: vseller,
              reportBrandUserId: vseller,
              noteContentTypeList: [], noteType: 0, spuIdList: [], tagIdList: [], recIdList: [],
              noteDataStartTime: day, noteDataEndTime: day,
              notePublishTimeStart: pubStart, notePublishTimeEnd: pubEnd,
              fansNumAccumLower: null, fansNumAccumUpper: null, ownOrderNote: false,
              staffLabelList: [], staffCountry: [], staffProvince: [], staffCity: [],
              pageNum, pageSize, sortDirect: '', sortColumn: '', noteCustomType: 0,
            }),
          });
          const j = await res.json().catch(() => null);
          const d = j?.data ?? {};
          return {
            stat: d.noteStatData ?? null,
            total: d.total ?? 0,
            totalPage: d.totalPage ?? 0,
            rows: (d.noteList ?? []).map((n) => ({
              noteId: String(n.noteId ?? ''),
              authorName: n.authorName ?? '',
              publishTime: n.notePublishTime ?? '',
              isRtb: n.isRtbAdver === 1,
              nd: n.noteData ?? null,
            })),
          };
        }, { vseller, day, pageNum: 1, pageSize: 1, pubStart, pubEnd }).catch(() => null);

      // 逐笔记分页版（合计行 + noteList 一起拿，同请求零额外成本）
      const noteRowsCall = async (day, pageNum) =>
        popup2.evaluate(async ({ vseller, day, pageNum, pageSize, pubStart, pubEnd }) => {
          const res = await fetch('https://ad.xiaohongshu.com/api/leona/creative_center/noteList', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({
              brandUserId: vseller,
              reportBrandUserId: vseller,
              noteContentTypeList: [], noteType: 0, spuIdList: [], tagIdList: [], recIdList: [],
              noteDataStartTime: day, noteDataEndTime: day,
              notePublishTimeStart: pubStart, notePublishTimeEnd: pubEnd,
              fansNumAccumLower: null, fansNumAccumUpper: null, ownOrderNote: false,
              staffLabelList: [], staffCountry: [], staffProvince: [], staffCity: [],
              pageNum, pageSize, sortDirect: '', sortColumn: '', noteCustomType: 0,
            }),
          });
          const j = await res.json().catch(() => null);
          const d = j?.data ?? {};
          return {
            stat: d.noteStatData ?? null,
            total: d.total ?? 0,
            totalPage: d.totalPage ?? 0,
            rows: (d.noteList ?? []).map((n) => ({
              noteId: String(n.noteId ?? ''),
              authorName: n.authorName ?? '',
              publishTime: n.notePublishTime ?? '',
              isRtb: n.isRtbAdver === 1,
              nd: n.noteData ?? null,
            })),
          };
        }, { vseller, day, pageNum, pageSize: 100, pubStart, pubEnd }).catch(() => null);

      // 轻探针模式（pull-t1 编排器用）：只取 T-1 第一页的 total/noteNum，单请求判定平台是否已出数
      if (process.env.STAT_PROBE_ONLY) {
        const probeDay = statDays[0];
        const r0 = await noteRowsCall(probeDay, 1);
        console.log(`PROBE_RESULT day=${probeDay} total=${r0 ? r0.total : 'null'} noteNum=${r0 && r0.stat ? r0.stat.noteNum : 'null'}`);
        await popup2.close().catch(() => {});
        await browser.close();
        await prisma.$disconnect();
        process.exit(0);
      }

      let skippedDays = 0;
      for (const day of statDays) {
        const dayDate = new Date(`${day}T00:00:00+08:00`);
        // 幂等跳过：历史天合计行已存在且有真实数据（impNum/noteNum > 0）→ 不再拉。
        // 「今天」与「早产零行」（平台未出数时返回空 stat 写下的 0 行，10-31 实例）都不跳过，
        // 否则 0 会永久冻结；真 0 投放的天在 T-7 窗口内每天多拉一次，代价可接受
        const todayCst = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
        const existed = await prisma.koxContentStatDaily
          .findUnique({ where: { brandId_day_vSellerId: { brandId: BRAND_ID, day: dayDate, vSellerId: vseller } }, select: { impNum: true, noteNum: true } })
          .catch(() => null);
        const hasRealData = existed && (Number(existed.impNum) > 0 || Number(existed.noteNum) > 0);
        if (hasRealData && day !== todayCst && !process.env.STAT_FORCE) { skippedDays += 1; continue; }
        let stat = null;
        const noteUpserts = [];
        let totalPages = 1;
        let emptyPages = 0;
        // 上限 100 页×100 行 = 1 万行/天/账号：20 页（2000 行）会截断特斯拉大投放日的逐笔记行
        for (let page = 1; page <= totalPages && page <= 100; page++) {
          const r = await noteRowsCall(day, page);
          if (!r) { console.log(`[${acc.name} ${day}] p${page} 无响应`); break; }
          if (r.stat) stat = r.stat;
          totalPages = r.totalPage || 1;
          for (const row of r.rows) {
            if (!row.noteId || !row.nd) continue;
            noteUpserts.push({
              brandId: 6,
              noteId: row.noteId,
              day: dayDate,
              impNum: F(row.nd.impNum), readFeedNum: F(row.nd.readFeedNum),
              engageCnt: F(row.nd.engageCnt), followCnt: F(row.nd.followCnt),
              authorName: row.authorName || null,
              vSellerId: vseller,
              notePublishTime: parsePubS(row.publishTime),
              isRtbAdver: row.isRtb,
            });
          }
          // 深分页被平台截断（页码递增但返回空行）时及时止损，避免空转到 totalPages
          if (!r.rows.length) { emptyPages += 1; if (emptyPages >= 2) break; } else { emptyPages = 0; }
          if (totalPages <= 1) break;
          await sleep(400);
        }
        if (stat) {
          upserts.push({
            brandId: 6,
            day: dayDate,
            vSellerId: vseller,
            vSellerName: acc.name,
            impNum: F(stat.impNum), readFeedNum: F(stat.readFeedNum), engageCnt: F(stat.engageCnt),
            followCnt: F(stat.followCnt), noteNum: F(stat.noteNum),
            ziranImpCnt: F(stat.ziranImpCnt), ziranReadCnt: F(stat.ziranReadCnt),
            tuiguangImpCnt: F(stat.tuiguangImpCnt), tuiguangReadCnt: F(stat.tuiguangReadCnt),
          });
        }
        if (!stat && !noteUpserts.length) { console.log(`[${acc.name} ${day}] 无数据`); continue; }
        // 逐日即时落库：合计行（全部笔记口径，总览用）+ 逐笔记行（时段发布口径，区域用）
        if (stat) {
          for (const r of upserts) {
            await prisma.koxContentStatDaily.upsert({
              where: { brandId_day_vSellerId: { brandId: r.brandId, day: r.day, vSellerId: r.vSellerId } },
              update: { impNum: r.impNum, readFeedNum: r.readFeedNum, engageCnt: r.engageCnt, followCnt: r.followCnt, noteNum: r.noteNum, ziranImpCnt: r.ziranImpCnt, ziranReadCnt: r.ziranReadCnt, tuiguangImpCnt: r.tuiguangImpCnt, tuiguangReadCnt: r.tuiguangReadCnt, vSellerName: r.vSellerName },
              create: r,
            });
          }
          upserts.length = 0;
        }
        for (const r of noteUpserts) {
          await prisma.koxContentNoteDaily.upsert({
            where: { brandId_noteId_day: { brandId: r.brandId, noteId: r.noteId, day: r.day } },
            update: { impNum: r.impNum, readFeedNum: r.readFeedNum, engageCnt: r.engageCnt, followCnt: r.followCnt, authorName: r.authorName, vSellerId: r.vSellerId, notePublishTime: r.notePublishTime, isRtbAdver: r.isRtbAdver },
            create: r,
          });
        }
      }
      okAcc += 1;
      console.log(`[${acc.name}] ${statDays.length - skippedDays}/${statDays.length} 天落库，跳过已存在 ${skippedDays} 天（${okAcc}/${accounts.filter((a) => a.status === 'active').length}）`);
      await popup2.close().catch(() => {});
      await backToList();
    }
    await prisma.sparkSyncLog.create({
      data: { brandId: 6, syncType: 'content_stat_daily', statDate: sEnd, fetched: okAcc, upserted: okAcc, message: `accounts ok ${okAcc}, days ${statDays.length}, pubWindow ${pubStart}~${pubEnd}` },
    });
    console.log(`[stat-daily] 完成：${okAcc} 账号 × ${statDays.length} 天（发布窗口 ${pubStart} ~ ${pubEnd}）`);
    await browser.close();
    await prisma.$disconnect();
    process.exit(0);
  }
  // ── stat-daily 模式结束 ──

  let idx = -1;
  for (let i = 0; i < (await rowsLoc.count()); i++) {
    if ((await rowsLoc.nth(i).innerText().catch(() => '')).includes(TARGET)) { idx = i; break; }
  }
  if (idx < 0) { console.error('未找到目标子账户'); await browser.close(); process.exit(1); }

  let popup = null;
  for (let attempt = 1; attempt <= 3 && !popup; attempt++) {
    const pp = ctx.waitForEvent('page', { timeout: 25000 }).catch(() => null);
    await rowsLoc.nth(idx).locator('text=跳转').first().click({ timeout: 8000 }).catch(() => {});
    await sleep(3500);
    popup = await pp;
    if (!popup) {
      await rowsLoc.nth(idx).locator('text=跳转').first().hover({ timeout: 4000 }).catch(() => {});
      await sleep(1500);
      const picks = listPage.locator('text="聚光平台"');
      for (let i = 0; i < (await picks.count()); i++) {
        if (await picks.nth(i).isVisible().catch(() => false)) {
          const p2 = ctx.waitForEvent('page', { timeout: 25000 }).catch(() => null);
          await picks.nth(i).click({ timeout: 6000 }).catch(() => {});
          popup = await p2;
          break;
        }
      }
    }
    if (popup) {
      // superlogin 中转页可能停留数秒才完成 SSO 跳转：等待 36s，中途 reload 一次
      for (let i = 0; i < 24; i++) {
        if (/vSellerId=[0-9a-f]/.test(popup.url())) break;
        await sleep(1500);
        if (i === 10) await popup.reload({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
      }
      if (/vSellerId=[0-9a-f]/.test(popup.url())) break;
      console.log(`[${attempt}] popup 落地异常: ${popup.url().slice(0, 80)}`);
      await popup.close().catch(() => {});
      popup = null;
    }
    // 兜底：平台改版后跳转可能不弹新窗、在当前页直接进入聚光——
    // 检测列表页已到聚光域时，按落地 URL 新开页复用会话，并立即恢复子账户列表页
    if (!popup) {
      // 人工接力窗口：跳转点击无反应时，最多等 2 分钟，请在浏览器里手动点击目标行的「跳转」
      console.log(`[assist] 若浏览器停在子账户列表页，请手动点击「${TARGET}」行的「跳转」按钮（等待最多 2 分钟）...`);
      for (let i = 0; i < 80; i++) {
        if (/vSellerId=|ad\.xiaohongshu\.com/.test(listPage.url())) break;
        await sleep(1500);
      }
      if (/vSellerId=|ad\.xiaohongshu\.com/.test(listPage.url())) {
        const landed = listPage.url();
        popup = await ctx.newPage();
        await popup.goto(landed, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
        await sleep(6000);
        listPage
          .goto('https://partner.xiaohongshu.com/partner/subAccount-list', { waitUntil: 'domcontentloaded', timeout: 45000 })
          .catch(() => {});
        await sleep(9000);
        idx = -1;
        for (let i = 0; i < (await rowsLoc.count()); i++) {
          if ((await rowsLoc.nth(i).innerText().catch(() => '')).includes(TARGET)) { idx = i; break; }
        }
      }
    }
    if (attempt < 3) {
      console.log(`[${attempt}] 跳转失败，冷却 20s 重试`);
      await sleep(20000);
      await listPage.goto('https://partner.xiaohongshu.com/partner/subAccount-list', { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
      await sleep(9000);
      idx = -1;
      for (let i = 0; i < (await rowsLoc.count()); i++) {
        if ((await rowsLoc.nth(i).innerText().catch(() => '')).includes(TARGET)) { idx = i; break; }
      }
      if (idx < 0) { console.error('重试未找到目标行'); await browser.close(); process.exit(1); }
    }
  }
  if (!popup) { console.error('未进入聚光'); await browser.close(); process.exit(1); }
  const vseller = (popup.url().match(/vSellerId=([0-9a-f]+)/) || [])[1] ?? '';
  console.log('[1] vSellerId=', vseller);

  // 进商业内容管理（模块会话）；SPA 导航会销毁执行上下文，整体重试
  let onManage = false;
  for (let mg = 1; mg <= 3 && !onManage; mg++) {
    await popup
      .goto(`https://ad.xiaohongshu.com/microapp/creativity/inspire?vSellerId=${vseller}`, { waitUntil: 'domcontentloaded', timeout: 45000 })
      .catch(() => {});
    await sleep(8000);
    await dismissAdModals(popup);
    await popup.locator('text=创意管理').first().click({ timeout: 6000 }).catch(() => {});
    await sleep(2000);
    await dismissAdModals(popup);
    await popup.locator('text=商业内容管理').first().click({ timeout: 6000 }).catch(() => {});
    await sleep(9000);
    onManage = await popup
      .evaluate(() => /商业内容管理/.test(document.body.innerText || ''))
      .catch(() => false);
    if (!onManage) console.log(`[2] 第 ${mg} 次未进入商业内容管理，重试 ...`);
  }
  if (!onManage) {
    console.error('未进入商业内容管理页');
    await popup.screenshot({ path: path.join(__dirname, 'state', 'jc-fail.png') }).catch(() => {});
    await browser.close();
    process.exit(1);
  }
  console.log('[2] 商业内容管理页 OK');

  // ── --ui-stat：UI驱动收割合计行（平台强制签名后接口拉数失效，改让页面自己签名发请求）──
  // 设日期区间→点查询→监听 noteList 响应取 noteStatData → 写 KoxContentStatDaily（与旧 stat-daily 同口径）
  if (process.argv.includes('--ui-stat')) {
    const sIdx = process.argv.indexOf('--start');
    const eIdx = process.argv.indexOf('--end');
    // 默认收割昨天（T-1 早上已出数；今天的数据平台次日才出）
    const dEnd = eIdx > -1 ? process.argv[eIdx + 1] : new Date(Date.now() - 86400000 + 8 * 3600_000).toISOString().slice(0, 10);
    const dStart = sIdx > -1 ? process.argv[sIdx + 1] : dEnd;
    const days = [];
    for (let d = dStart, g = 0; d <= dEnd && g++ < 60; d = new Date(new Date(`${d}T00:00:00Z`).getTime() + 86400000 + 8 * 3600000).toISOString().slice(0, 10)) days.push(d);
    console.log(`[ui-stat] UI驱动收割 ${dStart} ~ ${dEnd}（${days.length} 天）；vseller=${vseller}`);
    // ── DIAG：摸顶栏「笔记数据范围」预设 + 核心指标卡 DOM ──
    if (process.env.UI_STAT_DIAG === '1') {
      const dumpStrip = () => popup.evaluate(() => {
        const els = [...document.querySelectorAll('div,section')].filter((e) => { const r = e.getBoundingClientRect(); return r.top >= 60 && r.bottom <= 360 && r.width > 400 && (e.innerText || '').length > 30; });
        return els.sort((a, b) => (b.innerText || '').length - (a.innerText || '').length)[0]?.innerText.replace(/\s+/g, ' ').slice(0, 700) ?? '';
      }).catch((e) => String(e).slice(0, 100));
      const reqs = [];
      popup.on('request', (r) => {
        if (!/ad\.xiaohongshu\.com\/(api|edith)\//.test(r.url()) || r.method() !== 'POST') return;
        const m = (r.postData() || '').match(/noteDataStartTime":"(\d+-\d+-\d+)","noteDataEndTime":"(\d+-\d+-\d+)/);
        reqs.push(r.url().split('/').slice(-2).join('/') + (m ? ` ${m[1]}~${m[2]}` : ''));
      });
      console.log(`[DIAG] 初始strip: ${await dumpStrip()}`);
      for (const t of ['自定义', '近7天']) {
        const el = popup.getByText(t, { exact: true }).first();
        if ((await el.count().catch(() => 0)) && (await el.isVisible().catch(() => false))) { await el.click({ timeout: 3000 }).catch(() => {}); break; }
      }
      await sleep(1200);
      const opts = await popup.evaluate(() => {
        const vis = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
        return [...document.querySelectorAll('.d-popover, [class*=popover], [class*=dropdown]')].filter(vis).map((p) => (p.innerText || '').replace(/\s+/g, ' ').slice(0, 160));
      }).catch(() => []);
      console.log(`[DIAG] 预设弹层: ${JSON.stringify(opts)}`);
      await popup.getByText('昨天', { exact: true }).first().click({ timeout: 3000 }).catch(() => {});
      await sleep(3000);
      console.log(`[DIAG] 昨天strip: ${await dumpStrip()}`);
      console.log(`[DIAG] 昨天 fired: ${JSON.stringify(reqs.slice(-6))}`);
      reqs.length = 0;
      const zz = popup.getByText('自定义', { exact: true }).first();
      if (await zz.count().catch(() => 0)) { await zz.click({ timeout: 3000 }).catch(() => {}); await sleep(1200); }
      const idxs2 = await popup.evaluate(() => {
        const els = [...document.querySelectorAll('input')];
        return els.map((e, i) => ({ i, v: e.value, vis: !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length) })).filter((x) => x.vis && /^\d{4}-\d{2}-\d{2}$/.test(x.v)).map((x) => x.i);
      }).catch(() => []);
      if (idxs2.length >= 2) {
        for (const i of [idxs2[0], idxs2[1]]) {
          const inp = popup.locator('input').nth(i);
          await inp.click({ timeout: 3000 }).catch(() => {});
          await sleep(300);
          await inp.press('ControlOrMeta+a').catch(() => {});
          await inp.type('2026-12-04').catch(() => {});
          await inp.press('Enter').catch(() => {});
          await sleep(600);
        }
      }
      await sleep(3000);
      console.log(`[DIAG] 自定义12-04 strip: ${await dumpStrip()}`);
      console.log(`[DIAG] 自定义 fired: ${JSON.stringify(reqs.slice(-6))}`);
      await browser.close();
      await prisma.$disconnect();
      process.exit(0);
    }
    let lastResp = null;
    popup.on('response', async (res) => {
      if (!res.url().includes('creative_center/noteList')) return;
      try {
        const j = JSON.parse(await res.text());
        const reqDay = (res.request().postData() || '').match(/noteDataStartTime":"(\d{4}-\d{2}-\d{2})/)?.[1] ?? null;
        const endDay = (res.request().postData() || '').match(/noteDataEndTime":"(\d{4}-\d{2}-\d{2})/)?.[1] ?? null;
        lastResp = { day: reqDay, endDay, stat: j?.data?.noteStatData ?? null, total: j?.data?.total ?? 0, body: (res.request().postData() || '').replace(/"/g, "'").slice(0, 700) };
      } catch {}
    });
    const setDateRange = async (si, ei, val) => {
      await si.click({ timeout: 3000 }).catch(() => {});
      await sleep(400);
      await si.press('ControlOrMeta+a').catch(() => {});
      await si.type(val).catch(() => {});
      await si.press('Enter').catch(() => {});
      await sleep(600);
      await ei.click({ timeout: 3000 }).catch(() => {});
      await sleep(400);
      await ei.press('ControlOrMeta+a').catch(() => {});
      await ei.type(val).catch(() => {});
      await ei.press('Enter').catch(() => {});
      await sleep(600);
      return [(await si.inputValue().catch(() => '')), (await ei.inputValue().catch(() => ''))];
    };
    const F3 = (x) => { const n = Number(x); return Number.isFinite(n) ? Math.round(n) : 0; };
    // 12-06 DIAG 实证：顶栏「笔记数据范围」自定义+打字 → 核心指标卡即时显示单日真值（无网络请求，平台客户端直算）
    // 恒等式验证：[12-04~12-06]=2,446,898 = 12-04(1,206,151)+12-05(1,240,747)；平台12-03改版重算历史口径（12-01新921,236 vs 旧628,821）
    const num = (s) => Number(String(s ?? '').replace(/,/g, '')) || 0;
    const readStrip = () => popup.evaluate(() => {
      const els = [...document.querySelectorAll('div,section')].filter((e) => { const r = e.getBoundingClientRect(); return r.top >= 60 && r.bottom <= 360 && r.width > 400 && (e.innerText || '').length > 30; });
      return els.sort((a, b) => (b.innerText || '').length - (a.innerText || '').length)[0]?.innerText.replace(/\s+/g, ' ').slice(0, 1200) ?? '';
    }).catch(() => '');
    const visDateIdxs = () => popup.evaluate(() => {
      const els = [...document.querySelectorAll('input')];
      return els.map((e, i) => ({ i, v: e.value, vis: !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length) })).filter((x) => x.vis && /^\d{4}-\d{2}-\d{2}$/.test(x.v)).map((x) => x.i);
    }).catch(() => []);
    const typeInputs = async (indexes, val) => {
      for (const i of indexes) {
        const inp = popup.locator('input').nth(i);
        await inp.click({ timeout: 2500 }).catch(() => {});
        await sleep(250);
        await inp.press('ControlOrMeta+a').catch(() => {});
        await inp.type(val).catch(() => {});
        await inp.press('Enter').catch(() => {});
        await sleep(500);
      }
    };
    // 顶栏预设切换（触发器=DOM最前；选项在弹层内取，避免与触发器同名混淆）
    const pickPreset = async (label) => {
      for (const t of ['自定义', '昨天', '近7天', '近30天', '全部']) {
        const el = popup.getByText(t, { exact: true }).first();
        if ((await el.count().catch(() => 0)) && (await el.isVisible().catch(() => false))) { await el.click({ timeout: 2500 }).catch(() => {}); break; }
      }
      await sleep(1100);
      const pop = popup.locator('[class*=popover], [class*=dropdown]').filter({ hasText: '近7天' }).last();
      await pop.getByText(label, { exact: true }).first().click({ timeout: 2500 }).catch(() => {});
      await sleep(1000);
    };
    // 底栏差分查询（取 noteStatData 的自然/推广拆分——strip 若无对应卡再用）
    const fireQ = async (startDay) => {
      lastResp = null;
      const idxs = await visDateIdxs();
      const starts = [...new Set([idxs[0], idxs.length >= 4 ? idxs[idxs.length - 2] : undefined].filter((x) => x !== undefined))];
      if (!starts.length) return null;
      await typeInputs(starts, startDay);
      await popup.getByText('搜索', { exact: true }).first().click({ timeout: 4000 }).catch(() => {});
      for (let w = 0; w < 25 && !(lastResp && lastResp.day === startDay); w++) await sleep(1000);
      return lastResp && lastResp.day === startDay ? lastResp : null;
    };
    await pickPreset('自定义');
    let okDays = 0;
    for (const day of days) {
      const idxs = await visDateIdxs();
      if (idxs.length < 2) { console.log(`[ui-stat ${day}] 无可见日期输入对(idx=${idxs})`); break; }
      await typeInputs([idxs[0], idxs[1]], day);
      let strip = ''; let prev = null;
      for (let w = 0; w < 24; w++) { await sleep(700); strip = await readStrip(); if (strip && strip === prev && /曝光量/.test(strip)) break; prev = strip; }
      const imp = num(strip.match(/曝光量\s*([\d,]+)/)?.[1]);
      const read = num(strip.match(/阅读量\s*([\d,]+)/)?.[1]);
      const engage = num(strip.match(/互动量\s*([\d,]+)/)?.[1]);
      const follow = num(strip.match(/(?:涨粉|新增粉丝|新增关注|关注量)\s*([\d,]+)/)?.[1]);
      const noteN = num(strip.match(/笔记数[^\d]{0,8}([\d,]+)/)?.[1]);
      const zImp = num(strip.match(/自然曝光[^\d]{0,8}([\d,]+)/)?.[1]);
      const zRead = num(strip.match(/自然阅读[^\d]{0,8}([\d,]+)/)?.[1]);
      const tImp = num(strip.match(/(?:推广曝光|付费曝光)[^\d]{0,8}([\d,]+)/)?.[1]);
      const tRead = num(strip.match(/(?:推广阅读|付费阅读)[^\d]{0,8}([\d,]+)/)?.[1]);
      // 自然/推广与关注量不在卡片区（卡片区仅曝光/阅读/阅读率/互动 4 张）——用底栏 [D,今日]-[D+1,今日] 差分补
      let zImpF = zImp, zReadF = zRead, tImpF = tImp, tReadF = tRead, followF = follow;
      if (!zImpF && !tImpF) {
        const nextDay = new Date(new Date(`${day}T00:00:00Z`).getTime() + 86400000).toISOString().slice(0, 10);
        const a = await fireQ(day);
        const b = a ? await fireQ(nextDay) : null;
        if (a?.stat && b?.stat) {
          zImpF = F3(a.stat.ziranImpCnt) - F3(b.stat.ziranImpCnt);
          zReadF = F3(a.stat.ziranReadCnt) - F3(b.stat.ziranReadCnt);
          tImpF = F3(a.stat.tuiguangImpCnt) - F3(b.stat.tuiguangImpCnt);
          tReadF = F3(a.stat.tuiguangReadCnt) - F3(b.stat.tuiguangReadCnt);
          followF = F3(a.stat.followCnt) - F3(b.stat.followCnt);
        }
        // 顶栏被底栏操作重置为打字值——下一轮循环会重打，无碍
      }
      await popup.screenshot({ path: path.join(__dirname, 'state', `ui-stat-${day}.png`) }).catch(() => {});
      console.log(`[ui-stat ${day}] strip=${strip.slice(0, 300)}\n[ui-stat ${day}] 解析=${noteN}篇/${imp}曝光/${read}阅读/${engage}互动/${followF}关注 自然${zImpF}/${zReadF} 推广${tImpF}/${tReadF}`);
      if (process.env.UI_STAT_NOWRITE === '1') { console.log(`[ui-stat ${day}] NOWRITE 标定模式，不落库`); await sleep(1200); continue; }
      if (!imp && !read) { console.log(`[ui-stat ${day}] strip 无有效数字，跳过落库`); await sleep(1500); continue; }
      const dayDate = new Date(`${day}T00:00:00+08:00`);
      const vals = { impNum: imp, readFeedNum: read, engageCnt: engage, followCnt: followF, noteNum: noteN, ziranImpCnt: zImpF, ziranReadCnt: zReadF, tuiguangImpCnt: tImpF, tuiguangReadCnt: tReadF, vSellerName: TARGET };
      await prisma.koxContentStatDaily.upsert({
        where: { brandId_day_vSellerId: { brandId: BRAND_ID, day: dayDate, vSellerId: vseller } },
        update: vals,
        create: { brandId: BRAND_ID, day: dayDate, vSellerId: vseller, ...vals },
      }).catch((e) => console.log(`[ui-stat ${day}] upsert失败: ${String(e).slice(0, 120)}`));
      okDays += 1;
      console.log(`[ui-stat ${day}] 合计落库: ${noteN}篇/${imp}曝光/${read}阅读/${engage}互动/${followF}关注`);
      await sleep(1500);
    }
    await prisma.sparkSyncLog.create({
      data: { brandId: 6, syncType: 'content_stat_daily', statDate: dEnd, fetched: okDays, upserted: okDays, message: `ui-stat(UI驱动收割,绕平台签名) ok ${okDays}/${days.length} days` },
    }).catch(() => {});
    console.log(`[ui-stat] 完成：${okDays}/${days.length} 天`);
    await browser.close();
    await prisma.$disconnect();
    process.exit(0);
  }

  // ── --ui-notes：UI驱动逐笔记收割（Phase 2，平台签名强制后只能让页面自己发请求）──
  // 底栏设 [D,D] 单日 → 搜索 → 监听 noteList 响应收行 → 翻页 → KoxContentNoteDaily + KoxNote 回填
  if (process.argv.includes('--ui-notes')) {
    const sIdx = process.argv.indexOf('--start');
    const eIdx = process.argv.indexOf('--end');
    const dEnd0 = eIdx > -1 ? process.argv[eIdx + 1] : new Date(Date.now() - 86400000 + 8 * 3600_000).toISOString().slice(0, 10);
    const dStart0 = sIdx > -1 ? process.argv[sIdx + 1] : dEnd0;
    const ndays = [];
    for (let d = dStart0, g = 0; d <= dEnd0 && g++ < 60; d = new Date(new Date(`${d}T00:00:00Z`).getTime() + 86400000 + 8 * 3600000).toISOString().slice(0, 10)) ndays.push(d);
    console.log(`[ui-notes] 逐笔记收割 ${dStart0} ~ ${dEnd0}（${ndays.length} 天）；vseller=${vseller}`);
    // 响应监听：收页面自己签名的 noteList（含分页）
    let lastNote = null;
    const seenPages = new Set();
    let allRows = [];
    popup.on('response', async (res) => {
      if (!res.url().includes('creative_center/noteList')) return;
      try {
        const j = JSON.parse(await res.text());
        const b = JSON.parse(res.request().postData() || '{}');
        const pg = `${b.noteDataStartTime}_${b.noteDataEndTime}_p${b.pageNum}@${b.pageSize}`;
        lastNote = { start: b.noteDataStartTime, end: b.noteDataEndTime, pageNum: b.pageNum, pageSize: b.pageSize, sortColumn: b.sortColumn ?? '', sortDirect: b.sortDirect ?? '', total: j?.data?.total ?? 0, totalPage: j?.data?.totalPage ?? 0, rows: j?.data?.noteList ?? [] };
        if (!seenPages.has(pg)) { seenPages.add(pg); allRows.push(...(j?.data?.noteList ?? [])); }
      } catch {}
    });
    const visDateIdxs2 = () => popup.evaluate(() => {
      const els = [...document.querySelectorAll('input')];
      return els.map((e, i) => ({ i, v: e.value, vis: !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length) })).filter((x) => x.vis && /^\d{4}-\d{2}-\d{2}$/.test(x.v)).map((x) => x.i);
    }).catch(() => []);
    const typeInputs2 = async (indexes, val) => {
      for (const i of indexes) {
        const inp = popup.locator('input').nth(i);
        await inp.click({ timeout: 2500 }).catch(() => {});
        await sleep(250);
        await inp.press('ControlOrMeta+a').catch(() => {});
        await inp.type(val).catch(() => {});
        await inp.press('Enter').catch(() => {});
        await sleep(600);
      }
    };
    // 底栏预设（触发器=DOM 靠后的那份；弹层选项 scope 在含 近7天 的浮层内）
    const pickPresetBottom = async (label) => {
      for (const t of ['自定义', '昨天', '近7天', '近30天', '全部']) {
        const el = popup.getByText(t, { exact: true }).last();
        if ((await el.count().catch(() => 0)) && (await el.isVisible().catch(() => false))) { await el.click({ timeout: 2500 }).catch(() => {}); break; }
      }
      await sleep(1100);
      const pop = popup.locator('[class*=popover], [class*=dropdown]').filter({ hasText: '近7天' }).last();
      await pop.getByText(label, { exact: true }).first().click({ timeout: 2500 }).catch(() => {});
      await sleep(1000);
    };
    // ── DIAG 模式：摸底底栏区间提交 + 分页控件 ──
    if (process.env.UI_NOTES_DIAG === '1') {
      const D = ndays[ndays.length - 1];
      await pickPresetBottom('自定义');
      const idxs = await visDateIdxs2();
      console.log(`[DIAG] 可见日期输入 idx=${JSON.stringify(idxs)}`);
      if (idxs.length >= 2) await typeInputs2([idxs[idxs.length - 1], idxs[idxs.length - 2]], D);
      await popup.screenshot({ path: path.join(__dirname, 'state', 'ui-notes-diag.png') }).catch(() => {});
      await popup.getByText('搜索', { exact: true }).first().click({ timeout: 4000 }).catch(() => {});
      for (let w = 0; w < 20 && !(lastNote && lastNote.start === D); w++) await sleep(1000);
      console.log(`[DIAG] 搜索后请求: start=${lastNote?.start} end=${lastNote?.end} pageNum=${lastNote?.pageNum} pageSize=${lastNote?.pageSize} total=${lastNote?.total} totalPage=${lastNote?.totalPage}`);
      if (lastNote?.rows?.length) {
        const n0 = lastNote.rows[0];
        console.log(`[DIAG] 行0字段: ${Object.keys(n0).join(',')}`);
        console.log(`[DIAG] 行0样例: noteId=${n0.noteId} noteTitle=${String(n0.noteTitle).slice(0, 20)} notePublishTime=${n0.notePublishTime} noteData=${JSON.stringify(n0.noteData).slice(0, 200)}`);
        const probe = (lastNote.rows || []).find((r) => String(r.noteId) === '6b13acc6000000000e00385c');
        if (probe) console.log(`[DIAG] 露营笔记对照(库内12-06=imp923): imp=${probe.noteData?.impNum} read=${probe.noteData?.readFeedNum} like=${probe.noteData?.likeNum} cmt=${probe.noteData?.cmtNum} fav=${probe.noteData?.favNum} engage=${probe.noteData?.engageCnt}`);
      }
      // 分页控件盘点
      const pag = await popup.evaluate(() => {
        const vis = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
        const els = [...document.querySelectorAll('div,ul,li,span')].filter((e) => /条\/页/.test(e.innerText || '') && vis(e) && (e.innerText || '').length < 120);
        const pag = els.sort((a, b) => (a.innerText || '').length - (b.innerText || '').length)[0];
        if (!pag) return { err: 'no pagination text' };
        const html = pag.parentElement.parentElement.innerHTML.replace(/\s+/g, ' ');
        return { text: (pag.innerText || '').replace(/\s+/g, ' '), html: html.slice(0, 1500) };
      }).catch((e) => ({ err: String(e).slice(0, 120) }));
      console.log(`[DIAG] 分页区: ${JSON.stringify(pag).slice(0, 1600)}`);
      await browser.close();
      await prisma.$disconnect();
      process.exit(0);
    }
    // ── DIAG2：昨天预设行语义 + 页大小下拉 + 结束框/日历面板提交路径 ──
    if (process.env.UI_NOTES_DIAG === '2') {
      // 1) 昨天预设 → 搜索 → 看 total 与 dateKey 分布
      await pickPresetBottom('昨天');
      lastNote = null;
      await popup.getByText('搜索', { exact: true }).first().click({ timeout: 4000 }).catch(() => {});
      for (let w = 0; w < 20 && !lastNote; w++) await sleep(1000);
      if (lastNote) {
        const dks = {};
        for (const r of lastNote.rows) { const k = r.noteData?.dateKey ?? '无'; dks[k] = (dks[k] ?? 0) + 1; }
        console.log(`[DIAG2] 昨天查询: start=${lastNote.start} end=${lastNote.end} total=${lastNote.total} totalPage=${lastNote.totalPage} pageSize=${lastNote.pageSize}`);
        console.log(`[DIAG2] 页1 dateKey 分布: ${JSON.stringify(dks)}`);
      } else console.log('[DIAG2] 昨天查询无响应');
      // 2) 页大小下拉：点开 dump 选项
      const sizeSel = popup.getByText('条/页').first();
      if (await sizeSel.count().catch(() => 0)) {
        await sizeSel.click({ timeout: 2500 }).catch(() => {});
        await sleep(1200);
        const opts = await popup.evaluate(() => {
          const vis = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
          return [...document.querySelectorAll('.d-popover, [class*=popover], [class*=dropdown], .d-dropdown-menu')].filter(vis).map((p) => (p.innerText || '').replace(/\s+/g, ' ').slice(0, 120));
        }).catch(() => []);
        console.log(`[DIAG2] 页大小弹层: ${JSON.stringify(opts)}`);
        const big = popup.locator('[class*=popover], [class*=dropdown], .d-dropdown-menu').filter({ hasText: '条/页' }).last().getByText('100 条/页').first();
        if (await big.count().catch(() => 0)) { await big.click({ timeout: 2500 }).catch(() => {}); await sleep(1500); }
        const sizeTxt = await popup.evaluate(() => (document.body.innerText.match(/\d+ 条\/页/) || [])[0]).catch(() => '');
        console.log(`[DIAG2] 当前页大小显示: ${sizeTxt}`);
        if (lastNote && sizeTxt && !sizeTxt.startsWith('10')) {
          lastNote = null;
          await popup.getByText('搜索', { exact: true }).first().click({ timeout: 4000 }).catch(() => {});
          for (let w = 0; w < 20 && !lastNote; w++) await sleep(1000);
          console.log(`[DIAG2] 改页大小后: pageSize=${lastNote?.pageSize} total=${lastNote?.total} totalPage=${lastNote?.totalPage}`);
        }
      }
      // 3) 自定义 + 结束框提交路径实验：Tab / 日历面板
      await pickPresetBottom('自定义');
      const idxs3 = await visDateIdxs2();
      console.log(`[DIAG2] 自定义后可见日期输入 idx=${JSON.stringify(idxs3)}`);
      if (idxs3.length >= 2) {
        const si = idxs3[idxs3.length - 2];
        const ei = idxs3[idxs3.length - 1];
        const sInp = popup.locator('input').nth(si);
        const eInp = popup.locator('input').nth(ei);
        await sInp.click({ timeout: 2500 }).catch(() => {});
        await sleep(300);
        await sInp.press('ControlOrMeta+a').catch(() => {});
        await sInp.type('2026-12-04').catch(() => {});
        await sInp.press('Enter').catch(() => {});
        await sleep(800);
        await eInp.click({ timeout: 2500 }).catch(() => {});
        await sleep(1200);
        // 点开后 dump 可见日历/面板 + 全部输入框（含弹层内的）
        const panels = await popup.evaluate(() => {
          const vis = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
          const pans = [...document.querySelectorAll('[class*=calendar], [class*=daterange], [class*=picker], [class*=panel]')].filter(vis).map((p) => ({ cls: String(p.className).slice(0, 60), txt: (p.innerText || '').replace(/\s+/g, ' ').slice(0, 150) })).slice(0, 10);
          const inps = [...document.querySelectorAll('input')].map((e, i) => ({ i, v: e.value, vis: !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length) })).filter((x) => x.vis);
          return { pans, inps };
        }).catch((e) => ({ err: String(e).slice(0, 120) }));
        console.log(`[DIAG2] 结束框点开后面板: ${JSON.stringify(panels).slice(0, 1400)}`);
        await popup.screenshot({ path: path.join(__dirname, 'state', 'ui-notes-diag2.png') }).catch(() => {});
        // 试 Tab 提交
        await eInp.press('ControlOrMeta+a').catch(() => {});
        await eInp.type('2026-12-04').catch(() => {});
        await eInp.press('Tab').catch(() => {});
        await sleep(1000);
        await popup.getByText('搜索', { exact: true }).first().click({ timeout: 4000 }).catch(() => {});
        for (let w = 0; w < 15 && !(lastNote && lastNote.start === '2026-12-04'); w++) await sleep(1000);
        console.log(`[DIAG2] Tab提交后请求: start=${lastNote?.start} end=${lastNote?.end}`);
      }
      await browser.close();
      await prisma.$disconnect();
      process.exit(0);
    }
    // ── DIAG3：页大小30 + 排序键/noteData语义判定 + 翻页验证 ──
    if (process.env.UI_NOTES_DIAG === '3') {
      const setSize30 = async () => {
        const sel = popup.getByText('条/页').first();
        if (!(await sel.count().catch(() => 0))) return false;
        await sel.click({ timeout: 2500 }).catch(() => {});
        await sleep(1200);
        const opt = popup.locator('[class*=popover], [class*=dropdown]').filter({ hasText: '30 条/页' }).last().getByText('30 条/页', { exact: false }).first();
        if (!(await opt.count().catch(() => 0))) return false;
        await opt.click({ timeout: 2500 }).catch(() => {});
        await sleep(1500);
        return true;
      };
      console.log(`[DIAG3] 页大小调30: ${await setSize30()}`);
      lastNote = null;
      seenPages.clear();
      allRows = [];
      await popup.getByText('搜索', { exact: true }).first().click({ timeout: 4000 }).catch(() => {});
      for (let w = 0; w < 20 && !lastNote; w++) await sleep(1000);
      console.log(`[DIAG3] p1: pageSize=${lastNote?.pageSize} total=${lastNote?.total} totalPage=${lastNote?.totalPage}`);
      const dumpRows = (rs) => rs.map((r) => `${String(r.notePublishTime).slice(0, 10)}→dk${r.noteData?.dateKey ?? '无'} imp=${r.noteData?.impNum ?? '?'}`).join(' | ');
      console.log(`[DIAG3] p1行: ${dumpRows(lastNote?.rows ?? [])}`);
      // 翻页验证 ×2
      const nextBtn = popup.locator('[class*=pagination] [class*=next], .d-pagination-next, button:has-text("下一页")').first();
      for (let pg = 2; pg <= 3; pg++) {
        const before = seenPages.size;
        await nextBtn.click({ timeout: 3000 }).catch(() => {});
        for (let w = 0; w < 12 && seenPages.size === before; w++) await sleep(1000);
        console.log(`[DIAG3] 翻到p${pg}: ${seenPages.size > before ? 'ok' : '失败'} pageNum=${lastNote?.pageNum} 行: ${dumpRows((lastNote?.rows ?? []).slice(0, 8))}`);
      }
      await popup.screenshot({ path: path.join(__dirname, 'state', 'ui-notes-diag3.png') }).catch(() => {});
      await browser.close();
      await prisma.$disconnect();
      process.exit(0);
    }
    // ── DIAG4：分页条DOM完整dump + 跳页深采(判排序键/noteData语义) ──
    if (process.env.UI_NOTES_DIAG === '4') {
      const pagHtml = await popup.evaluate(() => {
        const vis = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
        const els = [...document.querySelectorAll('div,ul')].filter((e) => /共 \d+ 条/.test(e.innerText || '') && vis(e) && (e.innerText || '').length < 150);
        const host = els.sort((a, b) => (a.innerText || '').length - (b.innerText || '').length)[0]?.parentElement?.parentElement;
        return host ? host.innerHTML.replace(/\s+/g, ' ').slice(0, 3000) : 'not found';
      }).catch((e) => String(e).slice(0, 150));
      console.log(`[DIAG4] 分页条HTML: ${pagHtml}`);
      // 跳页输入（"跳至"旁的 input）
      const jump = popup.locator('[class*=pagination] input, [class*=jump] input').first();
      const jn = await jump.count().catch(() => 0);
      console.log(`[DIAG4] 跳页输入框: ${jn}`);
      if (jn) {
        await jump.click({ timeout: 2500 }).catch(() => {});
        await jump.fill('800').catch(() => {});
        await jump.press('Enter').catch(() => {});
        const before = seenPages.size;
        for (let w = 0; w < 15 && seenPages.size === before; w++) await sleep(1000);
        const rs = (lastNote?.rows ?? []).slice(0, 15).map((r) => `${String(r.notePublishTime).slice(0, 10)}→dk${r.noteData?.dateKey ?? '无'} imp=${r.noteData?.impNum ?? '?'}`).join(' | ');
        console.log(`[DIAG4] 跳800后: pageNum=${lastNote?.pageNum} 响应=${seenPages.size > before ? 'ok' : '无'} 行: ${rs}`);
      }
      await browser.close();
      await prisma.$disconnect();
      process.exit(0);
    }
    // ── DIAG5：p173 跳页卡死定向排查——全量请求/响应日志 + 对照跳 p50 ──
    if (process.env.UI_NOTES_DIAG === '5') {
      // 前置：页大小30 + 搜索出表格
      const sel5 = popup.getByText('条/页').first();
      if (await sel5.count().catch(() => 0)) {
        await sel5.click({ timeout: 2500 }).catch(() => {});
        await sleep(1200);
        const opt5 = popup.locator('[class*=popover], [class*=dropdown]').filter({ hasText: '30 条/页' }).last().getByText('30 条/页', { exact: false }).first();
        if (await opt5.count().catch(() => 0)) await opt5.click({ timeout: 2500 }).catch(() => {});
        await sleep(1500);
      }
      lastNote = null;
      await popup.getByText('搜索', { exact: true }).first().click({ timeout: 4000 }).catch(() => {});
      for (let w = 0; w < 20 && !lastNote; w++) await sleep(1000);
      console.log(`[DIAG5] 前置就绪: pageSize=${lastNote?.pageSize} totalPage=${lastNote?.totalPage}`);
      const reqsLog = [];
      popup.on('request', (rq) => { if (rq.url().includes('creative_center/noteList')) reqsLog.push(`>${rq.method()} body=${(rq.postData() || '').match(/"pageNum":(\d+),"pageSize":(\d+)/)?.[0]}`); });
      popup.on('response', async (rs) => { if (rs.url().includes('creative_center/noteList')) reqsLog.push(`<status=${rs.status()} head=${(await rs.text().catch(() => '')).slice(0, 80)}`); });
      const jump2 = popup.locator('[class*=pagination] input, [class*=jump] input').first();
      const tryJump = async (label, target) => {
        reqsLog.length = 0;
        await jump2.click({ timeout: 2500 }).catch(() => {});
        await jump2.fill(String(target)).catch(() => {});
        await jump2.press('Enter').catch(() => {});
        await sleep(9000);
        console.log(`[DIAG5] ${label} 跳${target}: ${JSON.stringify(reqsLog)} 页面显示=${await popup.evaluate(() => (document.body.innerText.match(/(\d+) \/ \d+ 页/) || [])[0] ?? '?').catch(() => '?')}`);
        await popup.screenshot({ path: path.join(__dirname, 'state', `ui-notes-diag5-${label}.png`) }).catch(() => {});
      };
      await tryJump('ctrl50', 50);
      await tryJump('target173', 173);
      await browser.close();
      await prisma.$disconnect();
      process.exit(0);
    }
    const F4 = (x) => { const n = Number(x); return Number.isFinite(n) ? Math.round(n) : 0; };
    const parsePub4 = (s) => { if (!s) return null; const d = new Date(String(s).replace(' ', 'T') + '+08:00'); return Number.isNaN(d.getTime()) ? null : d; };
    // ── 主流程（12-06 定论）：表格按 dateKey(最新数据日)倒序、行不受窗口过滤、结束日期框不可提交、
    //    noteData=单日值 → 放弃 [D,D] 窗口，改按「笔记发布时间」倒序收割顶部 N 页：
    //    发布数（只读 noteId/publishTime/authorName）完全覆盖 + 新笔记元数据回填 + dateKey 桶单日行 ──
    const PAGES = Number(process.env.UI_NOTES_PAGES || 100);
    const setSize30 = async () => {
      const sel = popup.getByText('条/页').first();
      if (!(await sel.count().catch(() => 0))) return false;
      await sel.click({ timeout: 2500 }).catch(() => {});
      await sleep(1200);
      const opt = popup.locator('[class*=popover], [class*=dropdown]').filter({ hasText: '30 条/页' }).last().getByText('30 条/页', { exact: false }).first();
      if (!(await opt.count().catch(() => 0))) return false;
      await opt.click({ timeout: 2500 }).catch(() => {});
      await sleep(1500);
      return true;
    };
    console.log(`[ui-notes] 页大小调30: ${await setSize30()}`);
    // 12-07 口径修复：noteData=请求窗口内累计（默认近7天）→ 底栏打 START=目标日：窗口=[D,今天]，平台数据只算到 D(dateKey=D) ⇒ noteData=真单日值
    // 历史补数（FILL_ONLY）：[D,今天] 窗口对历史日无效（noteData 算到最新物化日）——必须 [D,D]；
    // 🔴日期框输入顺序：先打 END 再打 START 才能双双生效（先 START 后 END 会被丢弃，2026-12-23 DIAG 实证）
    const FILL_ONLY = process.env.UI_NOTES_FILL_ONLY === '1';
    const FORCE_DD = FILL_ONLY || process.env.UI_NOTES_FORCE_DD === '1';
    const targetDay = dEnd0;
    const sIdxT = await visDateIdxs2();
    if (FORCE_DD && sIdxT.length >= 2) {
      // 先切「自定义」预设再打字（不切预设 END 框不收输入，11:49 实证 dateKey 仍=最新日）
      await pickPresetBottom('自定义');
      await typeInputs2([sIdxT[sIdxT.length - 1], sIdxT[sIdxT.length - 2]], targetDay);
    } else if (sIdxT.length >= 4) await typeInputs2([sIdxT[0], sIdxT[sIdxT.length - 2]], targetDay);
    else if (sIdxT.length >= 1) await typeInputs2([sIdxT[Math.max(0, sIdxT.length - 2)]], targetDay);
    console.log(`[ui-notes] 底栏 ${FORCE_DD ? `[${targetDay},${targetDay}]` : `START=${targetDay}`} 已打`);
    // 点「笔记发布时间」表头切倒序（最多点两次：无序/升序→倒序）
    const headBtn = popup.getByText('笔记发布时间', { exact: true }).first();
    if (await headBtn.count().catch(() => 0)) {
      for (let c = 0; c < 2; c++) {
        lastNote = null;
        await headBtn.click({ timeout: 2500 }).catch(() => {});
        for (let w = 0; w < 12 && !lastNote; w++) await sleep(1000);
        if (lastNote && /notePublishTime/i.test(lastNote.sortColumn) && /desc/i.test(lastNote.sortDirect)) break;
      }
    }
    console.log(`[ui-notes] 排序: ${lastNote?.sortColumn || '默认'} ${lastNote?.sortDirect || ''}`);
    lastNote = null;
    seenPages.clear();
    allRows = [];
    await popup.getByText('搜索', { exact: true }).first().click({ timeout: 4000 }).catch(() => {});
    for (let w = 0; w < 20 && !lastNote; w++) await sleep(1000);
    if (!lastNote) { console.log('[ui-notes] 首页无响应，退出'); await browser.close(); await prisma.$disconnect(); process.exit(1); }
    // dateKey 一致性强校验：窗口提交失败或平台已算到 D+1 时值非单日，拒绝落库
    if (FORCE_DD) {
      // 平台新行为(2026-12-23实证)：响应行 dateKey=数据截至日(恒最新物化日)与查询窗口无关，
      // [D,D] 窗口的行值=当日单日值（6b1566fb [12-06,12-06] imp2 与库内12-06桶分毫不差）
      // → FORCE_DD 改校验请求体窗口，不看 dateKey
      if (!(lastNote.start === targetDay && lastNote.end === targetDay)) {
        console.log(`[ui-notes] 窗口校验失败：请求=[${lastNote.start},${lastNote.end}]≠[${targetDay},${targetDay}]，中止`);
        await browser.close();
        await prisma.$disconnect();
        process.exit(1);
      }
      console.log(`[ui-notes] 窗口校验通过（[${targetDay},${targetDay}]，行值=当日单日值 ✓）`);
    } else {
      const badDk = (lastNote.rows || []).filter((r) => (r.noteData?.dateKey ?? '') !== targetDay).length;
      if (badDk) {
        console.log(`[ui-notes] dateKey校验失败：${badDk}/${(lastNote.rows || []).length} 行 dateKey≠${targetDay}（首行=${lastNote.rows?.[0]?.noteData?.dateKey}），窗口累计污染风险，中止`);
        await browser.close();
        await prisma.$disconnect();
        process.exit(1);
      }
      console.log(`[ui-notes] dateKey校验通过（全部=${targetDay}，单日值 ✓）`);
    }
    // 安全闸：默认序=发布时间倒序；若首页行非近期发布（排序可能被动过），中止防采到老笔记
    const topPub = String(lastNote.rows[0]?.notePublishTime ?? '').slice(0, 10);
    const pubGuardLo = new Date(new Date(`${dStart0}T00:00:00Z`).getTime() - 4 * 86400000).toISOString().slice(0, 10);
    if (!(topPub >= pubGuardLo)) {
      console.log(`[ui-notes] 首页最新发布=${topPub} 早于 ${pubGuardLo}（排序异常），中止`);
      await browser.close();
      await prisma.$disconnect();
      process.exit(1);
    }
    const total = lastNote.total || 0;
    const totalPage = Math.min(lastNote.totalPage || 1, PAGES);
    console.log(`[ui-notes] total=${total} 收割 ${totalPage} 页 @${lastNote.pageSize}`);
    const jump = popup.locator('[class*=pagination] input, [class*=jump] input').first();
    // 增量落库：每满 300 行先写库清缓冲（防长跑中断全丢）
    // 值不可变语义：已存在的 (noteId,day) 行跳过不覆盖——平台快照冻结，保留 fetchedAt=首写时间供重算水位消费
    // UI_NOTES_FILL_ONLY=1（历史补数模式，声明在上方日期输入处）：只对已存在行补空缺的赞评藏转四列，
    // 绝不建新行——新行会被水位重算消费导致曝光/阅读重复累加（旧累计快照已含历史天数）
    let filledEngage = 0;
    const pubLo = dStart0;
    const pubHi = dEnd0;
    const flushRows = async (rs) => {
      const cands = [];
      for (const n of rs) {
        const noteId = String(n.noteId ?? '');
        if (!noteId) continue;
        const nd = n.noteData;
        const dk = nd?.dateKey ?? null;
        const pub = parsePub4(n.notePublishTime);
        const pubDay = n.notePublishTime ? String(n.notePublishTime).slice(0, 10) : null;
        // FORCE_DD：[D,D] 窗口行值=当日单日值（dateKey 已与窗口无关），统一归 D 桶；pubDay 零行分支停用
        if (FORCE_DD) {
          cands.push({ noteId, day: new Date(`${targetDay}T00:00:00+08:00`), vals: { impNum: F4(nd?.impNum), readFeedNum: F4(nd?.readFeedNum), engageCnt: F4(nd?.engageCnt), followCnt: F4(nd?.followCnt), likeNum: F4(nd?.likeNum), cmtNum: F4(nd?.cmtNum), favNum: F4(nd?.favNum), shareNum: F4(nd?.shareNum), authorName: n.authorName || null, vSellerId: vseller, notePublishTime: pub, isRtbAdver: n.isRtbAdver === 1 } });
        } else {
          if (dk && dk === targetDay) {
            cands.push({ noteId, day: new Date(`${dk}T00:00:00+08:00`), vals: { impNum: F4(nd.impNum), readFeedNum: F4(nd.readFeedNum), engageCnt: F4(nd.engageCnt), followCnt: F4(nd.followCnt), likeNum: F4(nd.likeNum), cmtNum: F4(nd.cmtNum), favNum: F4(nd.favNum), shareNum: F4(nd.shareNum), authorName: n.authorName || null, vSellerId: vseller, notePublishTime: pub, isRtbAdver: n.isRtbAdver === 1 } });
          }
          if (pubDay && pubDay >= pubLo && pubDay <= pubHi && pubDay !== dk) {
            cands.push({ noteId, day: new Date(`${pubDay}T00:00:00+08:00`), vals: { impNum: 0, readFeedNum: 0, engageCnt: 0, followCnt: 0, likeNum: 0, cmtNum: 0, favNum: 0, shareNum: 0, authorName: n.authorName || null, vSellerId: vseller, notePublishTime: pub, isRtbAdver: n.isRtbAdver === 1 } });
          }
        }
      }
      if (!cands.length) return 0;
      const exKeys = await prisma.koxContentNoteDaily
        .findMany({ where: { brandId: BRAND_ID, OR: cands.map((c) => ({ noteId: c.noteId, day: c.day })) }, select: { noteId: true, day: true } })
        .then((rows) => new Set(rows.map((r) => `${r.noteId}@${r.day.getTime()}`)))
        .catch(() => new Set());
      const fresh = FILL_ONLY ? [] : cands.filter((c) => !exKeys.has(`${c.noteId}@${c.day.getTime()}`));
      for (let i = 0; i < fresh.length; i += 500) {
        await prisma.koxContentNoteDaily.createMany({ data: fresh.slice(i, i + 500).map((c) => ({ brandId: BRAND_ID, noteId: c.noteId, day: c.day, ...c.vals })) }).catch((e) => console.log(`createMany失败: ${String(e).slice(0, 100)}`));
      }
      // 已存在行（典型=05:00 stat-daily 子账户报表先写，或补数模式下的全部行）只补空缺的赞评藏转四列——必须裸 SQL：
      // Prisma update 会触发 @updatedAt 碰 fetchedAt，水位重算会把该行 imp/read 再累加一遍；
      // 这条路径的值不进重算，同批直接加进 KoxNote 主字段（"四列全空"守卫保证只生效一次，幂等）
      const stale = cands.filter((c) => exKeys.has(`${c.noteId}@${c.day.getTime()}`) && c.vals.likeNum != null);
      for (const c of stale) {
        // 🔴day 参数必须 naive 字符串+$6::timestamp：JS Date 经 Prisma 绑定成带 Z 的 timestamptz，
        // 与 naive 列比较时按会话时区(Asia/Shanghai)换算差 8h 永不匹配（12-23 实测 0 行命中）
        const dStr = c.day.toISOString().slice(0, 19);
        const r = await prisma.$executeRawUnsafe(
          `UPDATE "KoxContentNoteDaily" SET "likeNum"=$1,"cmtNum"=$2,"favNum"=$3,"shareNum"=$4 WHERE "brandId"=${BRAND_ID} AND "noteId"=$5 AND "day"=$6::timestamp AND "likeNum" IS NULL AND "cmtNum" IS NULL AND "favNum" IS NULL AND "shareNum" IS NULL`,
          c.vals.likeNum, c.vals.cmtNum, c.vals.favNum, c.vals.shareNum, c.noteId, dStr,
        ).catch((e) => { console.log(`[补列失败] ${c.noteId}@${dStr}: ${String(e).slice(0, 80)}`); return 0; });
        if (r > 0) {
          filledEngage += 1;
          await prisma.$executeRawUnsafe(
            `UPDATE "KoxNote" SET "likes"=COALESCE("likes",0)+$1,"comments"=COALESCE("comments",0)+$2,"collects"=COALESCE("collects",0)+$3,"shares"=COALESCE("shares",0)+$4 WHERE "noteId"=$5 AND "brandId"=${BRAND_ID}`,
            c.vals.likeNum, c.vals.cmtNum, c.vals.favNum, c.vals.shareNum, c.noteId,
          ).catch(() => {});
        }
      }
      return fresh.length;
    };
    let pending = [];
    let flushed = 0;
    // --from-page N：分段续跑（平台分页组件连续跳页上限 ~100-170 页/会话，超限需换进程接力）
    const fpIdx = process.argv.indexOf('--from-page');
    const fromPage = fpIdx > -1 && /^\d+$/.test(process.argv[fpIdx + 1] ?? '') ? Math.max(2, Number(process.argv[fpIdx + 1])) : 2;
    const progressFile = path.join(__dirname, 'state', 'ui-notes-progress.txt');
    let pace = 2500; // 自适应限速：触发限频后切 6000ms
    if (fromPage > 2) console.log(`[ui-notes] 分段续跑：从 p${fromPage} 开始`);
    for (let pg = fromPage; pg <= totalPage; pg++) {
      let advanced = false;
      for (let attempt = 0; attempt < 3 && !advanced; attempt++) {
        const before = seenPages.size;
        await jump.click({ timeout: 2500 }).catch(() => {});
        await jump.fill(String(pg)).catch(() => {});
        await jump.press('Enter').catch(() => {});
        for (let w = 0; w < 12 && seenPages.size === before; w++) await sleep(1000);
        advanced = seenPages.size > before;
        if (!advanced) {
          // 12-06 实证：连续快速跳页~170次后平台限频（歇~10分钟自愈）——冷却而非连环重试
          const coolMin = 8 + attempt * 4;
          console.log(`[ui-notes] p${pg} 跳页未响应(attempt${attempt + 1})，冷却 ${coolMin} 分钟（限频疑云），pace=${pace}ms`);
          await popup.screenshot({ path: path.join(__dirname, 'state', `ui-notes-jump-fail-p${pg}.png`) }).catch(() => {});
          await sleep(coolMin * 60000);
          pace = 6000; // 冷却后永久切慢节奏，降低再次触限概率
          if (attempt >= 1) {
            await dismissAdModals(popup);
            lastNote = null;
            await popup.getByText('搜索', { exact: true }).first().click({ timeout: 4000 }).catch(() => {});
            for (let w = 0; w < 15 && !lastNote; w++) await sleep(1000);
          }
        }
      }
      if (!advanced) { console.log(`[ui-notes] p${pg} 跳页失败×3，止步（progress=${pg - 1}）`); break; }
      try { fs.writeFileSync(progressFile, String(pg)); } catch {}
      pending.push(...(lastNote?.rows ?? []));
      if (pending.length >= 300 && process.env.UI_NOTES_NOWRITE !== '1') { flushed += await flushRows(pending); pending = []; }
      if (pg % 25 === 0) console.log(`  跳页进度 ${pg}/${totalPage}，累计 ${allRows.length} 行，已落库 ${flushed}`);
      await sleep(pace);
    }
    if (process.env.UI_NOTES_NOWRITE !== '1') flushed += await flushRows(pending);
    const rows = allRows;
    console.log(`[ui-notes] 收割 ${rows.length} 行，增量落库 ${flushed} 行${FILL_ONLY ? `（FILL_ONLY 补空列 ${filledEngage} 行）` : ''}`);
    const ndSample2 = rows.find((r) => r.noteData);
    if (ndSample2) fs.writeFileSync(path.join(__dirname, 'state', 'noteData-sample-ui.json'), JSON.stringify({ noteId: ndSample2.noteId, notePublishTime: ndSample2.notePublishTime, noteData: ndSample2.noteData }, null, 1), 'utf8');
    if (process.env.UI_NOTES_NOWRITE === '1') {
      const sample = rows.slice(0, 3).map((r) => `${String(r.notePublishTime).slice(0, 10)}/dk${r.noteData?.dateKey}/imp${r.noteData?.impNum}`);
      console.log(`[ui-notes] NOWRITE 样例: ${sample.join(' | ')}`);
      await browser.close();
      await prisma.$disconnect();
      process.exit(0);
    }
    // 4) KoxNote 元数据回填（标题/封面/发布时间/作者/链接；剔官号；占位符优先不覆盖真实值）
    if (allRows.length && process.env.UI_NOTES_NOWRITE !== '1') {
      const OFFICIAL_UID = '5cad9d230000000011005d41';
      const noteRows = allRows.filter((r) => r.noteId && String(r.authorUserId ?? '') !== OFFICIAL_UID);
      const officialSkipped = allRows.length - noteRows.length;
      const noteIds = noteRows.map((r) => String(r.noteId));
      const existing = [];
      for (let i = 0; i < noteIds.length; i += 20000) {
        existing.push(...await prisma.koxNote.findMany({ where: { brandId: BRAND_ID, noteId: { in: noteIds.slice(i, i + 20000) } }, select: { id: true, noteId: true, title: true, coverUrl: true, publishTime: true, authorName: true, noteUrl: true, rawJson: true } }).catch(() => []));
      }
      const exMap = new Map(existing.map((n) => [n.noteId, n]));
      const accounts = await prisma.kosAccount.findMany({ where: { brandId: BRAND_ID, status: 'enabled' }, select: { id: true, nickname: true } }).catch(() => []);
      const acctIdByNick = new Map(accounts.map((a) => [a.nickname, a.id]));
      let clsFn = null;
      try { clsFn = require(path.join(ROOT, 'backend', 'dist', 'common', 'note-classify.js')).classifyTeslaNote; } catch {}
      // 注意：新版 noteData=单日值（dateKey 日），不是旧累计口径——不叠加 KoxNote 指标主字段，只回填元数据
      let titleFixed = 0, coverFixed = 0, pubFixed = 0, created = 0;
      const createRowsN = [];
      const updateOpsN = [];
      for (const r of noteRows) {
        const rid = String(r.noteId);
        const prev = exMap.get(rid);
        const pub = parsePub4(r.notePublishTime);
        if (!prev) {
          let cls = null;
          try { cls = clsFn ? clsFn(r.noteTitle || '') : null; } catch {}
          createRowsN.push({
            noteId: rid, brandId: BRAND_ID,
            title: r.noteTitle || '(聚光笔记)', noteType: 'normal', accountType: 'KOS',
            accountId: r.authorName ? acctIdByNick.get(r.authorName) ?? null : null,
            authorName: r.authorName || null,
            publishTime: pub ?? new Date('2026-01-01T00:00:00+08:00'),
            isRtbAdver: r.isRtbAdver === 1 ? true : null,
            noteUrl: r.noteLink || null,
            coverUrl: r.noteImageUrl ? (String(r.noteImageUrl).startsWith('http://') ? String(r.noteImageUrl).replace('http://', 'https://') : r.noteImageUrl) : null,
            rawJson: { publish_time_approx: !pub, source: 'content_manage_ui' },
            statDate: pub ?? new Date('2026-01-01T00:00:00+08:00'),
            category: cls?.category ?? null, modelTag: cls?.modelTag ?? null,
          });
          created += 1;
          continue;
        }
        const data = {};
        const ph = !prev.title || PLACEHOLDER_TITLES.has(prev.title);
        if (r.noteTitle && ph) { data.title = r.noteTitle; titleFixed += 1; }
        if (r.noteImageUrl && !prev.coverUrl) {
          data.coverUrl = String(r.noteImageUrl).startsWith('http://') ? String(r.noteImageUrl).replace('http://', 'https://') : r.noteImageUrl;
          coverFixed += 1;
        }
        if (pub && (!prev.publishTime || Math.abs(pub.getTime() - prev.publishTime.getTime()) > 60000)) {
          data.publishTime = pub;
          const raw = { ...(prev.rawJson ?? {}) };
          delete raw.publish_time_approx;
          data.rawJson = raw;
          pubFixed += 1;
        }
        if (r.authorName && !prev.authorName) data.authorName = r.authorName;
        if (r.noteLink && !prev.noteUrl) data.noteUrl = r.noteLink;
        if (Object.keys(data).length) updateOpsN.push(prisma.koxNote.update({ where: { id: prev.id }, data }));
      }
      for (let i = 0; i < createRowsN.length; i += 500) await prisma.koxNote.createMany({ data: createRowsN.slice(i, i + 500) }).catch((e) => console.log(`createMany失败: ${String(e).slice(0, 100)}`));
      for (let i = 0; i < updateOpsN.length; i += 200) await prisma.$transaction(updateOpsN.slice(i, i + 200), { timeout: 120000, maxWait: 20000 }).catch((e) => console.log(`事务失败: ${String(e).slice(0, 100)}`));
      console.log(`[ui-notes] KoxNote: 剔官号 ${officialSkipped}；新建 ${created}；标题 ${titleFixed}/封面 ${coverFixed}/发布时间 ${pubFixed}`);
      await prisma.sparkSyncLog.create({
        data: { brandId: BRAND_ID, syncType: 'juguang_content', statDate: new Date(), fetched: allRows.length, upserted: created + titleFixed + coverFixed + pubFixed, message: `ui-notes(UI驱动逐笔,发布时间倒序) rows ${allRows.length} (official ${officialSkipped}), created ${created}, title ${titleFixed}, cover ${coverFixed}, pub ${pubFixed}` },
      }).catch(() => {});
    }
    console.log(`[ui-notes] 完成`);
    await browser.close();
    await prisma.$disconnect();
    process.exit(0);
  }

  // ── PROBE_PATCH=1：双patch验证——劫持页面签名栈为我们的请求体签名(过406的关键实验) ──
  if (process.env.PROBE_PATCH === '1') {
    const testBody = {
      brandUserId: vseller, reportBrandUserId: vseller,
      noteContentTypeList: [], noteType: 0, spuIdList: [], tagIdList: [], recIdList: [],
      noteDataStartTime: '2026-12-01', noteDataEndTime: '2026-12-01',
      notePublishTimeStart: '2026-11-01', notePublishTimeEnd: '2026-12-06',
      fansNumAccumLower: null, fansNumAccumUpper: null, ownOrderNote: false,
      staffLabelList: [], staffCountry: [], staffProvince: [], staffCity: [],
      pageNum: 1, pageSize: 10, sortDirect: '', sortColumn: '', noteCustomType: 0,
    };
    const results = [];
    popup.on('response', async (res) => {
      if (res.url().includes('creative_center/noteList')) {
        const t = await res.text().catch(() => '');
        let j = null; try { j = JSON.parse(t); } catch {}
        results.push({ status: res.status(), code: j?.code, total: j?.data?.total ?? null, dateKey: j?.data?.dateKey ?? null, rows: j?.data?.noteList?.length ?? 0, reqBodyDay: (res.request().postData() || '').match(/noteDataStartTime":"(\d+-\d+-\d+)/)?.[1] ?? null });
      }
    });
    await popup.context().addInitScript((arg) => {
      const SUB = arg.subBody;
      window.__pendingBody = null;
      window.__diag = { xywSet: 0, xywWrappedCalls: 0, xywNoteList: 0, fetchNoteList: 0, fetchSwapped: 0, xhrNoteList: 0, xhrSwapped: 0, href: location.href };
      let _xyw;
      Object.defineProperty(window, '_webmsxyw', {
        configurable: true,
        get: () => _xyw,
        set: (fn) => {
          window.__diag.xywSet += 1;
          _xyw = function (url, data) {
            window.__diag.xywWrappedCalls += 1;
            if (String(url).includes('creative_center/noteList')) {
              window.__diag.xywNoteList += 1;
              window.__pendingBody = SUB;
              return fn.call(window, url, SUB);
            }
            return fn.call(window, url, data);
          };
        },
      });
      const of_ = window.fetch;
      window.fetch = function (input, init) {
        try {
          const url = typeof input === 'string' ? input : (input && input.url) || '';
          if (url.includes('creative_center/noteList')) {
            window.__diag.fetchNoteList += 1;
            if (window.__pendingBody && init && typeof init === 'object' && 'body' in init) {
              init = { ...init, body: window.__pendingBody };
              window.__pendingBody = null;
              window.__diag.fetchSwapped += 1;
            }
          }
        } catch {}
        return of_.apply(this, init !== undefined ? [input, init] : [input]);
      };
      const oo_ = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function (m, url) {
        if (String(url).includes('creative_center/noteList')) {
          window.__diag.xhrNoteList += 1;
          if (window.__pendingBody) {
            this.__swapBody = window.__pendingBody;
            window.__pendingBody = null;
            window.__diag.xhrSwapped += 1;
          }
        }
        return oo_.apply(this, arguments);
      };
      const os_ = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.send = function (body) {
        if (this.__swapBody) { body = this.__swapBody; this.__swapBody = null; }
        return os_.call(this, body);
      };
    }, { subBody: JSON.stringify(testBody) });
    await popup.reload({ waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
    await sleep(15000);
    console.log(`[PROBE_PATCH] noteList 响应 ${results.length} 个:`);
    for (const r of results) console.log(`  ${JSON.stringify(r)}`);
    const diag = await popup.evaluate(() => window.__diag).catch(() => null);
    const frames = popup.frames().map((f) => f.url().slice(0, 80));
    console.log(`[PROBE_PATCH] 主frame诊断: ${JSON.stringify(diag)}`);
    console.log(`[PROBE_PATCH] frames(${frames.length}): ${frames.join(' | ')}`);
    for (const f of popup.frames()) {
      if (f === popup.mainFrame()) continue;
      const d = await f.evaluate(() => window.__diag).catch(() => null);
      if (d) console.log(`[PROBE_PATCH] 子frame诊断(${f.url().slice(0, 60)}): ${JSON.stringify(d)}`);
    }
    console.log(`[PROBE_PATCH] 判定: ${results.some((r) => r.status === 200 && r.total > 0 && r.reqBodyDay === '2026-12-01') ? '✅ 通了——页面签名栈可为我们的请求体签名' : '❌ 未通'}`);
    // UI 能力盘点：日期筛选/查询按钮/分页器/页大小选项/表格行数
    const ui = await popup.evaluate(() => {
      const txt = document.body.innerText;
      const sel = [...document.querySelectorAll('.ant-select-selection-item, [class*=select] [class*=selection-item]')].map((e) => (e.textContent || '').trim()).filter(Boolean).slice(0, 12);
      const inputs = [...document.querySelectorAll('input')].map((e) => e.placeholder || e.value || '').filter(Boolean).slice(0, 10);
      const pagText = (document.querySelector('[class*=pagination]')?.innerText || '').replace(/\s+/g, ' ');
      const tableRows = document.querySelectorAll('[class*=table] tbody tr, .ant-table-tbody tr').length;
      const dateWords = ['今日', '昨日', '近7天', '近30天', '自定义', '查询', '重置'].filter((w) => txt.includes(w));
      return { sel, inputs, pagText: pagText.slice(0, 150), tableRows, dateWords };
    }).catch((e) => ({ err: String(e).slice(0, 150) }));
    console.log(`[PROBE_PATCH] UI盘点: ${JSON.stringify(ui, null, 1)}`);
    await browser.close();
    await prisma.$disconnect();
    process.exit(0);
  }

  if (process.env.PROBE_SIGN === '1') {
    let captured = null;
    popup.on('request', (req) => {
      if (!captured && req.url().includes('creative_center/noteList') && req.method() === 'POST') {
        try { captured = { headers: req.headers(), body: req.postData() || '' }; } catch {}
      }
    });
    await popup.reload({ waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
    await sleep(12000);
    for (const label of ['已读', '我知道了', '暂时忽略']) {
      const btn = popup.getByText(label, { exact: true }).first();
      if (await btn.count().catch(() => 0)) { await btn.click({ timeout: 2000 }).catch(() => {}); await sleep(500); }
    }
    await sleep(3000);
    if (!captured) { console.log('[PROBE_SIGN] 未捕获 noteList 请求'); await browser.close(); process.exit(1); }
    const passHeaders = {};
    for (const [k, v] of Object.entries(captured.headers)) {
      if (!/^(cookie|content-length|:|host|connection|accept-encoding)$/i.test(k)) passHeaders[k] = v;
    }
    console.log(`[PROBE_SIGN] 捕获体: ${captured.body.slice(0, 200)}`);
    const out = await popup.evaluate(async ({ passHeaders, body }) => {
      const url = 'https://ad.xiaohongshu.com/api/leona/creative_center/noteList';
      const call = async (b) => {
        const res = await fetch(url, { method: 'POST', credentials: 'include', headers: passHeaders, body: b });
        const t = await res.text().catch(() => '');
        let total = null; try { total = JSON.parse(t)?.data?.total ?? null; } catch {}
        return { status: res.status, total, head: t.slice(0, 120) };
      };
      const exact = await call(body);
      const b2 = JSON.parse(body); b2.pageNum = 2;
      const page2 = await call(JSON.stringify(b2));
      const b3 = JSON.parse(body); b3.noteDataStartTime = '2026-12-01'; b3.noteDataEndTime = '2026-12-01';
      const dayChg = await call(JSON.stringify(b3));
      return { exact, page2, dayChg };
    }, { passHeaders, body: captured.body }).catch((e) => ({ evalErr: String(e).slice(0, 300) }));
    console.log(`[PROBE_SIGN] 原样复放: ${JSON.stringify(out.exact)}`);
    console.log(`[PROBE_SIGN] 改pageNum=2: ${JSON.stringify(out.page2)}`);
    console.log(`[PROBE_SIGN] 改日期12-01: ${JSON.stringify(out.dayChg)}`);
    // 探测导出/下载能力
    const exp = await popup.evaluate(() => {
      const texts = document.body.innerText;
      const btns = [...document.querySelectorAll('button, [role=button], a')].map((b) => (b.textContent || '').trim()).filter((t) => /导出|下载|报表/.test(t));
      return { hasExportText: /导出/.test(texts), btns: [...new Set(btns)].slice(0, 8) };
    }).catch(() => ({ hasExportText: false, btns: [] }));
    console.log(`[PROBE_SIGN] 页面含"导出"字样: ${exp.hasExportText}，相关按钮: ${JSON.stringify(exp.btns)}`);
    await browser.close();
    await prisma.$disconnect();
    process.exit(0);
  }



  if (process.env.PROBE_RAW === '1') {
    const reqs = [];
    popup.on('request', (req) => {
      const u = req.url();
      if (/ad\.xiaohongshu\.com\/(api|edith)\//.test(u) && req.method() === 'POST') {
        try { reqs.push({ url: u, headers: req.headers(), body: (req.postData() || '').slice(0, 400) }); } catch {}
      }
    });
    const respLog = [];
    popup.on('response', async (res) => {
      const u = res.url();
      if (/ad\.xiaohongshu\.com\/(api|edith)\//.test(u) && res.request().method() === 'POST') {
        const t = await res.text().catch(() => '');
        respLog.push({ url: u, status: res.status(), head: t.slice(0, 500) });
      }
    });
    await popup.reload({ waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
    await sleep(4000);
    for (const label of ['已读', '我知道了', '暂时忽略']) {
      const btn = popup.getByText(label, { exact: true }).first();
      if (await btn.count().catch(() => 0)) { await btn.click({ timeout: 2000 }).catch(() => {}); await sleep(500); }
    }
    await sleep(9000);
    console.log(`[PROBE_RAW] POST 请求 ${reqs.length} 个 / 响应 ${respLog.length} 个`);
    const byUrl = new Map();
    for (const r of respLog) byUrl.set(r.url, r);
    for (const [url, r] of byUrl) {
      const short = url.replace('https://ad.xiaohongshu.com', '').slice(0, 120);
      console.log(`  [${r.status}] ${short}\n  resp: ${r.head.replace(/\s+/g, ' ').slice(0, 300)}`);
    }
    // 打印含 note 关键字的成功请求的完整请求头与请求体（复放模板）
    for (const q of reqs) {
      if (!/note|creative|kos|content/i.test(q.url)) continue;
      const st = byUrl.get(q.url)?.status;
      if (st !== 200) continue;
      console.log(`  [复放模板 ${st}] ${q.url.replace('https://ad.xiaohongshu.com', '')}`);
      console.log(`  headers: ${JSON.stringify(q.headers)}`);
      console.log(`  body: ${q.body}`);
    }
    await popup.screenshot({ path: path.join(__dirname, 'state', 'probe-raw-manage.png') }).catch(() => {});
    console.log('[PROBE_RAW] 截图 state/probe-raw-manage.png');
    await browser.close();
    await prisma.$disconnect();
    process.exit(0);
  }

  // ── --stat-direct：按日口径走「直达入口」拉合计行+逐笔记行 ──
  // 2026-12-03 背景：子账户列表跳转路径被平台风控连续拦截（未进入商业内容管理），
  // 而本直达入口畅通；两条路调的是同一个 creative_center/noteList 接口，
  // 仅 noteDataStartTime/noteDataEndTime 参数不同（按日 vs 累计）。
  // 因此这里复用直达 popup，按 --stat-daily 同参数同口径拉数、同表落库，绕开导航风控。
  if (process.argv.includes('--stat-direct')) {
    const sIdx = process.argv.indexOf('--start');
    const eIdx = process.argv.indexOf('--end');
    const todayStr = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
    const dEnd = eIdx > -1 ? process.argv[eIdx + 1] : new Date(new Date(`${todayStr}T00:00:00Z`).getTime() - 86400000 + 8 * 3600000).toISOString().slice(0, 10);
    const dStart = sIdx > -1 ? process.argv[sIdx + 1] : dEnd;
    const days = [];
    for (let d = dStart, g = 0; d <= dEnd && g++ < 60; d = new Date(new Date(`${d}T00:00:00Z`).getTime() + 86400000 + 8 * 3600000).toISOString().slice(0, 10)) days.push(d);
    const PUB_DAYS = Number(process.env.PUB_WINDOW_DAYS || 35);
    const pStart = new Date(new Date(`${todayStr}T00:00:00Z`).getTime() - PUB_DAYS * 86400000 + 8 * 3600000).toISOString().slice(0, 10);
    console.log(`[stat-direct] 直达路径 ${dStart} ~ ${dEnd}（${days.length} 天）；发布窗口 ${pStart} ~ ${todayStr}；vseller=${vseller}`);
    const F2 = (x) => { const n = Number(x); return Number.isFinite(n) ? Math.round(n) : 0; };
    const parsePub2 = (s) => { if (!s) return null; const d = new Date(String(s).replace(' ', 'T') + '+08:00'); return Number.isNaN(d.getTime()) ? null : d; };
    const dayCall = (day, pageNum) =>
      popup.evaluate(async ({ vseller, day, pageNum, pageSize, pubStart, pubEnd }) => {
        const res = await fetch('https://ad.xiaohongshu.com/api/leona/creative_center/noteList', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            brandUserId: vseller,
            reportBrandUserId: vseller,
            noteContentTypeList: [], noteType: 0, spuIdList: [], tagIdList: [], recIdList: [],
            noteDataStartTime: day, noteDataEndTime: day,
            notePublishTimeStart: pubStart, notePublishTimeEnd: pubEnd,
            fansNumAccumLower: null, fansNumAccumUpper: null, ownOrderNote: false,
            staffLabelList: [], staffCountry: [], staffProvince: [], staffCity: [],
            pageNum, pageSize, sortDirect: '', sortColumn: '', noteCustomType: 0,
          }),
        });
        const j = await res.json().catch(() => null);
        const d = j?.data ?? {};
        return {
          stat: d.noteStatData ?? null,
          total: d.total ?? 0,
          totalPage: d.totalPage ?? 0,
          rows: (d.noteList ?? []).map((n) => ({
            noteId: String(n.noteId ?? ''),
            authorName: n.authorName ?? '',
            publishTime: n.notePublishTime ?? '',
            isRtb: n.isRtbAdver === 1,
            nd: n.noteData ?? null,
          })),
        };
      }, { vseller, day, pageNum, pageSize: 100, pubStart: pStart, pubEnd: todayStr }).catch(() => null);

    const todayCst = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
    let okDays = 0;
    let skippedDays = 0;
    for (const day of days) {
      const dayDate = new Date(`${day}T00:00:00+08:00`);
      const existed = await prisma.koxContentStatDaily
        .findUnique({ where: { brandId_day_vSellerId: { brandId: BRAND_ID, day: dayDate, vSellerId: vseller } }, select: { impNum: true, noteNum: true } })
        .catch(() => null);
      const hasRealData = existed && (Number(existed.impNum) > 0 || Number(existed.noteNum) > 0);
      if (hasRealData && day !== todayCst && !process.env.STAT_FORCE) { skippedDays += 1; continue; }
      let stat = null;
      const noteUpserts = [];
      let totalPages = 1;
      let emptyPages = 0;
      for (let page = 1; page <= totalPages && page <= 100; page++) {
        const r = await dayCall(day, page);
        if (!r) { console.log(`[stat-direct ${day}] p${page} 无响应`); break; }
        if (r.stat) stat = r.stat;
        totalPages = r.totalPage || 1;
        for (const row of r.rows) {
          if (!row.noteId || !row.nd) continue;
          noteUpserts.push({
            brandId: BRAND_ID,
            noteId: row.noteId,
            day: dayDate,
            impNum: F2(row.nd.impNum), readFeedNum: F2(row.nd.readFeedNum),
            engageCnt: F2(row.nd.engageCnt), followCnt: F2(row.nd.followCnt),
            authorName: row.authorName || null,
            vSellerId: vseller,
            notePublishTime: parsePub2(row.publishTime),
            isRtbAdver: row.isRtb,
          });
        }
        if (!r.rows.length) { emptyPages += 1; if (emptyPages >= 2) break; } else { emptyPages = 0; }
        if (totalPages <= 1) break;
        await sleep(400);
      }
      if (stat) {
        await prisma.koxContentStatDaily.upsert({
          where: { brandId_day_vSellerId: { brandId: BRAND_ID, day: dayDate, vSellerId: vseller } },
          update: { impNum: F2(stat.impNum), readFeedNum: F2(stat.readFeedNum), engageCnt: F2(stat.engageCnt), followCnt: F2(stat.followCnt), noteNum: F2(stat.noteNum), ziranImpCnt: F2(stat.ziranImpCnt), ziranReadCnt: F2(stat.ziranReadCnt), tuiguangImpCnt: F2(stat.tuiguangImpCnt), tuiguangReadCnt: F2(stat.tuiguangReadCnt), vSellerName: TARGET },
          create: { brandId: BRAND_ID, day: dayDate, vSellerId: vseller, vSellerName: TARGET, impNum: F2(stat.impNum), readFeedNum: F2(stat.readFeedNum), engageCnt: F2(stat.engageCnt), followCnt: F2(stat.followCnt), noteNum: F2(stat.noteNum), ziranImpCnt: F2(stat.ziranImpCnt), ziranReadCnt: F2(stat.ziranReadCnt), tuiguangImpCnt: F2(stat.tuiguangImpCnt), tuiguangReadCnt: F2(stat.tuiguangReadCnt) },
        });
      }
      if (!stat && !noteUpserts.length) { console.log(`[stat-direct ${day}] 无数据`); continue; }
      for (const r of noteUpserts) {
        await prisma.koxContentNoteDaily.upsert({
          where: { brandId_noteId_day: { brandId: r.brandId, noteId: r.noteId, day: r.day } },
          update: { impNum: r.impNum, readFeedNum: r.readFeedNum, engageCnt: r.engageCnt, followCnt: r.followCnt, authorName: r.authorName, vSellerId: r.vSellerId, notePublishTime: r.notePublishTime, isRtbAdver: r.isRtbAdver },
          create: r,
        });
      }
      okDays += 1;
      console.log(`[stat-direct ${day}] 合计=${stat ? `${F2(stat.noteNum)}篇/${F2(stat.impNum)}曝光` : '无'} 逐笔=${noteUpserts.length}行`);
    }
    await prisma.sparkSyncLog.create({
      data: { brandId: 6, syncType: 'content_stat_daily', statDate: dEnd, fetched: okDays, upserted: okDays, message: `stat-direct(直达路径绕风控) ok ${okDays}/${days.length} days, skip ${skippedDays}, vseller=${vseller}` },
    });
    console.log(`[stat-direct] 完成：${okDays}/${days.length} 天落库，跳过已存在 ${skippedDays} 天`);
    await browser.close();
    await prisma.$disconnect();
    process.exit(0);
  }

  // PROBE_WINDOW=1：验证 noteData 窗口语义（窗口值 vs 累计值），输出结论后退出
  if (process.env.PROBE_WINDOW === '1') {
    const probeCall = async (ds, de) =>
      popup.evaluate(async ({ vseller, ds, de }) => {
        const res = await fetch('https://ad.xiaohongshu.com/api/leona/creative_center/noteList', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            brandUserId: vseller,
            reportBrandUserId: vseller,
            noteContentTypeList: [],
            noteType: 0,
            spuIdList: [],
            tagIdList: [],
            recIdList: [],
            noteDataStartTime: ds,
            noteDataEndTime: de,
            notePublishTimeStart: '',
            notePublishTimeEnd: '',
            fansNumAccumLower: null,
            fansNumAccumUpper: null,
            ownOrderNote: false,
            staffLabelList: [],
            staffCountry: [],
            staffProvince: [],
            staffCity: [],
            pageNum: 1,
            pageSize: 5,
            sortDirect: '',
            sortColumn: '',
            noteCustomType: 0,
          }),
        });
        const j = await res.json().catch(() => null);
        const d = j?.data ?? {};
        const keys = Object.keys(d).filter((k) => k !== 'noteList');
        const sample = {};
        for (const k of keys) sample[k] = d[k];
        return { keys, sample, row0: (d.noteList ?? [])[0]?.noteData ?? null, rowCount: (d.noteList ?? []).length };
      }, { vseller, ds, de }).catch((e) => ({ err: String(e).slice(0, 120) }));
    for (const [label, ds, de] of [['no-window', '', ''], ['w2', '2026-10-05', '2026-10-07']]) {
      const r = await probeCall(ds, de);
      console.log(`=== [${label}] ds=${ds} de=${de} rows=${r.rowCount ?? '-'}`);
      console.log('data keys:', JSON.stringify(r.keys ?? r));
      console.log('non-list fields:', JSON.stringify(r.sample ?? {}).slice(0, 800));
      console.log('row0 noteData:', JSON.stringify(r.row0));
    }
    await browser.close();
    await prisma.$disconnect();
    process.exit(0);
  }

  // 分页拉取（--days N = 增量：只拉近 N 天发布的笔记；缺省全量）
  const DRYP = process.argv.includes('--dry-run');
  const daysIdx = process.argv.indexOf('--days');
  const INC_DAYS = daysIdx > -1 ? Number(process.argv[daysIdx + 1]) || 0 : 0;
  let pubStart = '';
  let pubEnd = '';
  if (INC_DAYS > 0) {
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
    pubEnd = today;
    pubStart = new Date(new Date(`${today}T00:00:00Z`).getTime() - (INC_DAYS - 1) * 86400000 + 8 * 3600000)
      .toISOString()
      .slice(0, 10);
    console.log(`[增量] 发布时间窗口: ${pubStart} ~ ${pubEnd}`);
  }
  let pageNum = 1;
  let totalPage = 1;
  let total = 0;
  const rowsAll = [];
  for (; pageNum <= Math.min(totalPage || 1, MAX_PAGES); pageNum++) {
    let r = null;
    for (let rtry = 1; rtry <= 3; rtry++) {
      r = await popup
        .evaluate(async ({ vseller, pageNum, pageSize, pubStart, pubEnd }) => {
          const post = async (body) => {
            const res = await fetch('https://ad.xiaohongshu.com/api/leona/creative_center/noteList', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'include',
              body: JSON.stringify(body),
            });
            const raw = await res.text();
            let j = null;
            try { j = JSON.parse(raw); } catch {}
            return j;
          };
          const body = {
            brandUserId: vseller,
            reportBrandUserId: vseller,
            noteContentTypeList: [],
            noteType: 0,
            spuIdList: [],
            tagIdList: [],
            recIdList: [],
            notePublishTimeStart: pubStart,
            notePublishTimeEnd: pubEnd,
            fansNumAccumLower: null,
            fansNumAccumUpper: null,
            ownOrderNote: false,
            staffLabelList: [],
            staffCountry: [],
            staffProvince: [],
            staffCity: [],
            pageNum,
            pageSize,
            sortDirect: '',
            sortColumn: '',
            noteCustomType: 0,
          };
          const j = await post(body);
          const d = j?.data ?? {};
          return {
            ok: j?.code === 0 || j?.success === true,
            msg: j?.msg ?? '',
            total: d.total ?? 0,
            totalPage: d.totalPage ?? 0,
            pageSize: d.pageSize ?? pageSize,
            rows: (d.noteList ?? []).map((n) => ({
              noteId: String(n.noteId ?? ''),
              title: n.noteTitle ?? '',
              cover: n.noteImageUrl ?? '',
              link: n.noteLink ?? '',
              publishTime: n.notePublishTime ?? '',
              authorName: n.authorName ?? '',
              authorUserId: n.authorUserId ?? '',
              authorFans: Number(n.authorFansNum ?? 0),
              isRtb: n.isRtbAdver === 1,
              nd: n.noteData ?? null,
            })),
          };
        }, { vseller, pageNum, pageSize: PAGE_SIZE, pubStart, pubEnd })
        .catch((e) => ({ ok: false, msg: String(e).slice(0, 120), rows: [], totalPage: 0, total: 0, pageSize: PAGE_SIZE }));
      if (r.ok && r.rows.length) break;
      if (rtry < 3) {
        console.log(`[page ${pageNum}] try${rtry} 失败（${r.msg || 'empty'}），5s 后重试 ...`);
        await sleep(5000);
      }
    }
    if (!r.ok || !r.rows.length) {
      console.log(`[page ${pageNum}] 失败或空: ${r.msg || 'empty'}`);
      if (pageNum === 1) { console.error('首页即失败，终止'); break; }
      break;
    }
    if (pageNum === 1) {
      total = r.total;
      totalPage = r.totalPage;
      console.log(`[2] total=${total} totalPage=${totalPage} pageSize=${r.pageSize}`);
    }
    rowsAll.push(...r.rows);
    if (pageNum % 20 === 0) console.log(`  进度 ${pageNum}/${totalPage}，累计 ${rowsAll.length}`);
    // JG_PROBE=1：只拉 2 页，用于探测 noteData 字段
    if (process.env.JG_PROBE === '1' && pageNum >= 2) break;
    if (pageNum >= totalPage) break;
    await sleep(600);
  }
  console.log(`[3] 拉取 ${rowsAll.length}/${total} 行`);
  if (DRYP) {
    console.log('样例:', JSON.stringify(rowsAll.slice(0, 2)), null, 1).slice(0, 800);
    if (rowsAll[0]?.nd) {
      console.log('noteData 字段:', JSON.stringify(rowsAll[0].nd));
      console.log('noteData2 字段:', JSON.stringify(rowsAll[1]?.nd ?? {}));
    }
    await browser.close();
    await prisma.$disconnect();
    return;
  }

  // ── 写库：KoxNote 回填（标题/封面/发布时间/作者/链接）+ 新建未入库笔记 ──
  // 剔官号：authorUserId = 特斯拉官号 userId（5cad9d23...）的笔记不抓不写
  const OFFICIAL_UID = '5cad9d230000000011005d41';
  const noteRows = rowsAll.filter((r) => r.noteId && r.authorUserId !== OFFICIAL_UID);
  const officialSkipped = rowsAll.length - noteRows.length;
  if (officialSkipped) console.log(`[3.5] 剔除官号笔记 ${officialSkipped} 篇`);
  let titleFixed = 0, coverFixed = 0, pubFixed = 0, authorFixed = 0, metricFixed = 0, missing = 0, created = 0;
  const createRows = [];
  const updateOps = [];
  const noteIds = noteRows.map((r) => r.noteId).filter(Boolean);
  const existing = [];
  for (let i = 0; i < noteIds.length; i += 20000) {
    const chunk = noteIds.slice(i, i + 20000);
    const part = await prisma.koxNote.findMany({
      where: { brandId: BRAND_ID, noteId: { in: chunk } },
      select: { id: true, noteId: true, title: true, coverUrl: true, publishTime: true, authorName: true, noteUrl: true, rawJson: true },
    });
    existing.push(...part);
  }
  const exMap = new Map(existing.map((n) => [n.noteId, n]));
  const accounts = await prisma.kosAccount.findMany({
    where: { brandId: BRAND_ID, status: 'enabled' },
    select: { id: true, nickname: true },
  });
  const acctIdByNick = new Map(accounts.map((a) => [a.nickname, a.id]));
  const parsePub = (s) => {
    if (!s) return null;
    const d = new Date(String(s).replace(' ', 'T') + '+08:00');
    return Number.isNaN(d.getTime()) ? null : d;
  };

  // ── 指标叠加：noteData（商业内容管理累计口径，权威源）→ KoxNote 主字段 ──
  // 字段名做容错映射（平台字段名可能变化），首个样本落盘 state/noteData-sample.json 便于核对
  const numOrUndef = (v) => { const n = Number(v); return Number.isFinite(n) && v !== null && v !== '' ? n : undefined; };
  const pickMetric = (nd, keys) => { for (const k of keys) { const v = numOrUndef(nd?.[k]); if (v != null) return v; } return undefined; };
  // 实测字段（2026-10-02 state/noteData-sample.json）：impNum 曝光 / readFeedNum 阅读 / engageCnt 互动 /
  // likeNum 赞 / cmtNum 评 / favNum 藏 / shareNum 分享 / followCnt 关注（累计口径，dateKey 为数据截至日）
  const metricsOf = (nd) => {
    if (!nd || typeof nd !== 'object') return null;
    const m = {
      exposure: pickMetric(nd, ['impNum', 'impCnt', 'impressionNum', 'impression', 'exposureNum', 'showNum']),
      views: pickMetric(nd, ['readFeedNum', 'readNum', 'readCnt', 'clickNum', 'viewNum', 'viewsNum']),
      // 注意：KoxNote 无 interaction 存储列（互动=赞+藏+评+分享 查询期相加），engageCnt 不落库
      likes: pickMetric(nd, ['likeNum', 'likeCnt', 'likesNum', 'digNum']),
      collects: pickMetric(nd, ['favNum', 'collectNum', 'collectCnt', 'collectsNum', 'favoriteNum']),
      comments: pickMetric(nd, ['cmtNum', 'commentNum', 'commentCnt', 'commentsNum']),
      shares: pickMetric(nd, ['shareNum', 'shareCnt', 'sharesNum', 'forwardNum']),
      followCount: pickMetric(nd, ['followCnt', 'followNum', 'followsNum']),
      // 线索效果（用户已在商业内容管理开启该列组）：私信咨询数=进线 / 私信开口数 / 私信留资数 / 表单提交
      pmInquiries: pickMetric(nd, ['messageOpenCnt', 'msgConsultNum', 'messageConsultCnt']),
      pmOpenings: pickMetric(nd, ['messageDrivingOpenCnt', 'msgOpenNum', 'msgOpenCnt']),
      pmLeads: pickMetric(nd, ['msgLeadsNum', 'messageLeadsNum', 'msgLeadsCnt']),
      formLeads: pickMetric(nd, ['leadsSuccess', 'formSubmitNum', 'formLeadsNum']),
    };
    const hit = Object.values(m).filter((v) => v != null);
    return hit.length ? m : null;
  };
  fs.mkdirSync(path.join(__dirname, 'state'), { recursive: true });
  const ndSample = noteRows.find((r) => r.nd);
  if (ndSample) {
    fs.writeFileSync(path.join(__dirname, 'state', 'noteData-sample.json'), JSON.stringify({ noteId: ndSample.noteId, noteData: ndSample.nd }, null, 1), 'utf8');
    console.log('[metrics] noteData 样本已存 state/noteData-sample.json');
  } else {
    console.log('[metrics] 警告：本批行无 noteData 字段，跳过指标叠加');
  }

  for (const r of noteRows) {
    const prev = exMap.get(r.noteId);
    const m = metricsOf(r.nd);
    const mData = m
      ? Object.fromEntries(Object.entries(m).filter(([, v]) => v != null))
      : {};
    if (!prev) {
      // 新建未入库笔记（真实发布时间/标题/作者，作者可匹配基线账号时挂 accountId）——收集后批量 createMany
      const pub = parsePub(r.publishTime);
      const accountId = r.authorName ? acctIdByNick.get(r.authorName) ?? null : null;
      // 规则分类（内容类型 + 车型标签）：复用 backend 编译产物 note-classify，避免新建笔记标签缺失
      let cls = null;
      try {
        cls = (classifyNote || (classifyNote = require(path.join(ROOT, 'backend', 'dist', 'common', 'note-classify.js')).classifyTeslaNote))(r.title || '');
      } catch { cls = null; }
      createRows.push({
        noteId: r.noteId,
        brandId: BRAND_ID,
        title: r.title || '(聚光笔记)',
        noteType: 'normal',
        accountType: 'KOS',
        accountId,
        authorName: r.authorName || null,
        publishTime: pub ?? new Date('2026-01-01T00:00:00+08:00'),
        isRtbAdver: r.isRtb ? true : null,
        noteUrl: r.link || null,
        coverUrl: r.cover ? (r.cover.startsWith('http://') ? r.cover.replace('http://', 'https://') : r.cover) : null,
        rawJson: { publish_time_approx: !pub, source: 'content_manage' },
        statDate: pub ?? new Date('2026-01-01T00:00:00+08:00'),
        category: cls?.category ?? null,
        modelTag: cls?.modelTag ?? null,
        ...mData,
      });
      created += 1;
      continue;
    }
    const data = {};
    const ph = !prev.title || PLACEHOLDER_TITLES.has(prev.title);
    if (r.title && ph) { data.title = r.title; titleFixed += 1; }
    if (r.cover && (!prev.coverUrl || prev.coverUrl === '')) {
      data.coverUrl = r.cover.startsWith('http://') ? r.cover.replace('http://', 'https://') : r.cover;
      coverFixed += 1;
    }
    // 发布时间一律以平台真实值覆盖（商业内容管理为权威源）
    const pub = parsePub(r.publishTime);
    if (pub) {
      const differs = !prev.publishTime || Math.abs(pub.getTime() - prev.publishTime.getTime()) > 60000;
      if (differs) {
        data.publishTime = pub;
        const raw = { ...(prev.rawJson ?? {}) };
        delete raw.publish_time_approx;
        data.rawJson = raw;
        pubFixed += 1;
      }
    }
    if (r.authorName && !prev.authorName) { data.authorName = r.authorName; authorFixed += 1; }
    if (r.link && !prev.noteUrl) data.noteUrl = r.link;
    // 指标叠加（商业内容管理累计口径，覆盖式刷新：曝光/阅读/赞/藏/评/分享/关注/私信四项）
    for (const [k, v] of Object.entries(mData)) {
      if (v != null && prev[k] !== v) { data[k] = v; metricFixed += 1; }
    }
    if (Object.keys(data).length) updateOps.push(prisma.koxNote.update({ where: { id: prev.id }, data }));
  }
  // 批量写库：createMany 分批 + 事务分组 update（逐条 await 4 万条要 3 小时，分批降到分钟级）
  for (let i = 0; i < createRows.length; i += 500) {
    await prisma.koxNote.createMany({ data: createRows.slice(i, i + 500) });
  }
  console.log(`[4.1] 批量新建 ${createRows.length} 篇完成`);
  for (let i = 0; i < updateOps.length; i += 200) {
    await prisma.$transaction(updateOps.slice(i, i + 200), { timeout: 120000, maxWait: 20000 });
    if ((i / 200) % 20 === 0) console.log(`  写库进度 ${Math.min(i + 200, updateOps.length)}/${updateOps.length}`);
  }
  console.log(`[4.2] 批量更新 ${updateOps.length} 条完成`);
  console.log(`[4] KoxNote: 回填 标题 ${titleFixed} / 封面 ${coverFixed} / 发布时间 ${pubFixed} / 作者 ${authorFixed}；指标刷新 ${metricFixed}；新建 ${created}；库内未覆盖 ${missing}`);

  await prisma.sparkSyncLog.create({
    data: {
      brandId: BRAND_ID,
      syncType: 'juguang_content',
      statDate: new Date(),
      fetched: rowsAll.length,
      upserted: titleFixed + coverFixed + pubFixed + authorFixed + metricFixed + created,
      message: `content-manage rows ${rowsAll.length}/${total} (official skipped ${officialSkipped}), title ${titleFixed}, cover ${coverFixed}, publishTime ${pubFixed}, author ${authorFixed}, metrics ${metricFixed}, created ${created}`,
    },
  }).catch(() => {});

  await browser.close();
  await prisma.$disconnect();
  console.log('=== 商业内容管理同步完成 ===');
})().catch((e) => { console.error(e.message); process.exit(1); });

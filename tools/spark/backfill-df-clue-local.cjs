#!/usr/bin/env node
// 线索两表本机补数(服务器 IP 被风控封锁时的隧道模式):本机拉 MCC 线索两视图,
// 经 SSH 隧道写入生产库 ClueAnalysisDaily / ClueAcqToolDaily。
// 用法: DATABASE_URL=tunnel node backfill-df-clue-local.cjs --brand=7 --start=2026-11-22 --end=2026-11-24
// cookie 从 DB SparkOrgConfig 读(需该 cookie 在本机网络下有效)。
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://saas:Susan%402017@127.0.0.1:15432/saas_prod?schema=public';
const { createRequire } = require('module');
const path = require('path');
const backendRequire = createRequire('C:/Users/Ning/Desktop/马克听/saas/backend/package.json');
const { PrismaClient } = backendRequire('@prisma/client');
const p = new PrismaClient();
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1';
const argOf = (k, d) => { const i = process.argv.indexOf(k); return i > -1 ? process.argv[i + 1] : d; };
const BRAND = Number(argOf('--brand', '7'));
const START = argOf('--start', '2026-11-22');
const END = argOf('--end', new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }));
const mccNum = (v) => { if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v) : 0; const s = String(v ?? '').replace(/,/g, '').trim(); const n = Number(s); return Number.isFinite(n) ? Math.round(n) : 0; };
const str = (v) => String(v ?? '').trim();
const targetRowMap = (r) => {
  const m = new Map();
  const list = Array.isArray(r.targetList) ? r.targetList : Array.isArray(r.targetVos) ? r.targetVos : [];
  for (const t of list ?? []) { const v = t.targetValue ?? t.targetOriginValue ?? t.targetDownloadValue; if (v != null && v !== '') m.set(String(t.targetCode), v); }
  for (const [k, v] of Object.entries(r)) { if (k !== 'targetList' && k !== 'targetVos' && v != null && v !== '') m.set(k, v); }
  return m;
};
const mk = (l) => ({ selected: 1, labelValue: l, labelName: l });

async function pullView(cookie, viewAlias, targets, day) {
  const rows = [];
  for (let pageNo = 1; pageNo <= 40; pageNo++) {
    const body = {
      viewAlias, dynamicTargets: targets, sorts: [],
      page: { pageNo, pageSize: 200 },
      frontFilterList: [
        { hide: 0, foldType: 0, require: 1, filterField: 'date_key', filterFieldName: '线索生成时间', filterType: 10, timeFilter: { disableRange: 0, limitMax: 366, quickDates: [6, 11, 16, 21, 36, 41, 46, 51], values: [day, day], pattern: 10, timeShowType: 11 } },
        { filterType: 20, selectFilter: { selectType: 10, selectShowType: 0, valueSource: 0, selectLabels: [{ labelValue: 'all_key', labelName: '合计', selected: 0 }, { selected: 1, labelValue: 'date_key', labelName: '按天' }, { selected: 0, labelValue: 'week_key', labelName: '按周' }, { selected: 0, labelValue: 'month_key', labelName: '按月' }] }, hide: 0, foldType: 0, require: 1, filterField: 'time_dim', filterFieldName: '时间维度' },
      ],
    };
    const res = await fetch('https://mcc.xiaohongshu.com/api/vision/mcc_dashboard/target_detail_list', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, 'User-Agent': UA, Origin: 'https://mcc.xiaohongshu.com', Referer: 'https://mcc.xiaohongshu.com/micro/clues-data' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    if (res.status === 401) throw Object.assign(new Error('会话失效(401)'), { code: 'DEAD' });
    const j = await res.json().catch(() => null);
    if (!j || (j.code !== 0 && j.success !== true)) throw new Error(`MCC API ${res.status}: ${JSON.stringify(j).slice(0, 100)}`);
    const d = j.data?.detailListVo ?? {};
    const list = d.detailVoList ?? d.detailDataList ?? [];
    rows.push(...list);
    if (rows.length >= (d.total ?? 0) || list.length < 200) break;
  }
  return rows;
}

(async () => {
  const cfg = await p.sparkOrgConfig.findUnique({ where: { brandId: BRAND } });
  if (!cfg?.cookie) { console.error(`brand${BRAND} 无 cookie`); process.exit(2); }
  const days = [];
  for (let t = new Date(`${START}T00:00:00+08:00`).getTime(); t <= new Date(`${END}T00:00:00+08:00`).getTime(); t += 864e5) {
    days.push(new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }));
  }
  console.log(`本机线索补数 brand${BRAND}: ${START} ~ ${END} 共 ${days.length} 天`);
  let anaRows = 0, acqRows = 0, upAna = 0, upAcq = 0;
  for (const day of days) {
    // 线索分析
    const ana = await pullView(cfg.cookie, 'mcc_assets_clueManage_clueAnalysisListView',
      ['pro_user_id', 'pro_user_name', 'sub_user_id', 'sub_user_name', 'new_clue_cnt', 'new_ads_clue_cnt', 'new_nature_clue_cnt', 'leads_user_cnt'], day);
    for (const r of ana) {
      const m = targetRowMap(r);
      const subUserId = str(m.get('sub_user_id'));
      if (!subUserId) continue;
      const dayStr = str(m.get('date_key')) || day;
      const data = {
        subUserName: str(m.get('sub_user_name')) || null,
        proUserId: str(m.get('pro_user_id')) || null,
        proUserName: str(m.get('pro_user_name')) || null,
        clueCnt: mccNum(m.get('new_clue_cnt')),
        adsClueCnt: mccNum(m.get('new_ads_clue_cnt')),
        natureClueCnt: mccNum(m.get('new_nature_clue_cnt')),
        leadsUserCnt: mccNum(m.get('leads_user_cnt')),
      };
      await p.clueAnalysisDaily.upsert({
        where: { brandId_day_subUserId: { brandId: BRAND, day: new Date(`${dayStr}T00:00:00.000Z`), subUserId } },
        create: { brandId: BRAND, day: new Date(`${dayStr}T00:00:00.000Z`), subUserId, ...data },
        update: data,
      });
      anaRows++;
    }
    // 获客工具统计
    const acq = await pullView(cfg.cookie, 'mcc_assets_clueManage_customerAcquisitionView',
      ['date_key', 'pro_user_id', 'pro_user_name', 'is_consult', 'is_chat', 'is_msg_leads', 'is_service_card_leads', 'is_qw_add_leads', 'is_book_comp_leads', 'is_landing_page_leads', 'is_wechat_leads', 'is_app_card_leads'], day);
    for (const r of acq) {
      const m = targetRowMap(r);
      const subUserId = str(m.get('pro_user_id'));
      const dayStr = str(m.get('date_key'));
      if (!subUserId || !/^\d{4}-\d{2}-\d{2}$/.test(dayStr)) continue;
      const data = {
        subUserName: str(m.get('pro_user_name')) || null,
        consultCnt: mccNum(m.get('is_consult')),
        chatCnt: mccNum(m.get('is_chat')),
        msgLeads: mccNum(m.get('is_msg_leads')),
        serviceCardLeads: mccNum(m.get('is_service_card_leads')),
        wecomCardLeads: mccNum(m.get('is_qw_add_leads')),
        bookingLeads: mccNum(m.get('is_book_comp_leads')),
        landingPageLeads: mccNum(m.get('is_landing_page_leads')),
        wechatCopyLeads: mccNum(m.get('is_wechat_leads')),
        tradeCardLeads: mccNum(m.get('is_app_card_leads')),
      };
      await p.clueAcqToolDaily.upsert({
        where: { brandId_day_subUserId: { brandId: BRAND, day: new Date(`${dayStr}T00:00:00.000Z`), subUserId } },
        create: { brandId: BRAND, day: new Date(`${dayStr}T00:00:00.000Z`), subUserId, ...data },
        update: data,
      });
      acqRows++;
    }
    upAna++; upAcq++;
    console.log(`  ${day}: 线索 ${ana.length} 行 · 获客 ${acq.length} 行`);
    await new Promise((r) => setTimeout(r, 1200));
  }
  console.log(`完成 ${days.length} 天: clue_analysis 累计 ${anaRows} 行 · clue_acq_tool 累计 ${acqRows} 行`);
  await p.$disconnect();
})().catch(e => { console.error('ERR', e.message); process.exit(e.code === 'DEAD' ? 2 : 1); });

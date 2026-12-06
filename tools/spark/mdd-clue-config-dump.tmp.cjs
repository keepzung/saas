// 探针补充：dump 线索视图 config 原始结构（临时）
const { PrismaClient } = require('@prisma/client');
const p = new PrismaClient();
const BASE = 'https://mcc.xiaohongshu.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
(async () => {
  const org = await p.sparkOrgConfig.findFirst({ where: { brandId: 5, active: true } });
  const h = { 'Content-Type': 'application/json', Cookie: org.cookie, 'User-Agent': UA, Origin: BASE, Referer: `${BASE}/micro/clues-data`, 'Accept-Language': 'zh-CN,zh;q=0.9' };
  for (const viewAlias of ['mcc_assets_clueManage_clueAnalysisListView', 'mcc_assets_clueManage_customerAcquisitionView']) {
    const res = await fetch(`${BASE}/api/vision/mcc_dashboard/target_config_list`, { method: 'POST', headers: h, body: JSON.stringify({ viewAlias, chart: '', bizCode: 'mcc_assets_clueManage' }) });
    const j = await res.json();
    const d = j.data ?? {};
    console.log('===', viewAlias, 'top keys:', Object.keys(d));
    const s = JSON.stringify(d);
    console.log('size:', s.length);
    // 找所有像指标码的字符串
    const codes = [...s.matchAll(/"targetCode":"([^"]+)"/g)].map((m) => m[1]);
    console.log('targetCode 数:', codes.length, '样例:', [...new Set(codes)].slice(0, 40).join(', '));
    const noteLike = [...new Set(codes)].filter((c) => /note|phone|mobile|tel/i.test(c));
    console.log('★ note/phone 相关:', noteLike.join(', ') || '(无)');
  }
  await p.$disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });

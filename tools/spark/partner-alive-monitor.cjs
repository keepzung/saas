// 静默对照实验探活器: node partner-alive-monitor.cjs [maxMinutes=125]
// 每 5 分钟从本机(与登录同一住宅 IP)探活 partner 会话, 记录存活曲线;
// 死亡 → 打印存活时长并 exit 1; 到时仍活 → 打印"存活超窗"并 exit 0
const fs = require('fs');
const path = require('path');
const cookie = fs.readFileSync(path.join(__dirname, 'state', 'partner-silent-cookie.txt'), 'utf8').trim();
const maxMinutes = Number(process.argv[2] || 125);
const INTERVAL = 5 * 60 * 1000;
const t0 = Date.now();
const ts = () => new Date(t0 + (Date.now() - t0)).toLocaleTimeString('zh-CN', { hour12: false });

async function probeAlive() {
  try {
    const res = await fetch('https://partner.xiaohongshu.com/api/vision/dashboard/target_detail_list', {
      method: 'POST',
      headers: {
        Cookie: cookie,
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Origin: 'https://partner.xiaohongshu.com',
        Referer: 'https://partner.xiaohongshu.com/partner/watch-dashboard',
      },
      body: JSON.stringify({
        reportCode: '',
        viewAlias: 'partner_customerManage_monitorAssistant_vsellerMonitorView',
        chart: 'virtual_seller',
        dynamicTargets: ['virtual_seller_id'],
        page: { pageNo: 1, pageSize: 1 },
        frontFilterList: [],
        compFrontFilterList: [],
      }),
    });
    const j = await res.json().catch(() => ({}));
    if (res.status === 401 || res.status === 403 || j.code === 902) return { alive: false, brief: `http=${res.status} code=${j.code}` };
    if (/login|signin/i.test(res.url || '')) return { alive: false, brief: 'redirect login' };
    return { alive: true, brief: `http=${res.status} code=${j.code}` };
  } catch (e) {
    return { alive: null, brief: `network ${String(e.message).slice(0, 50)}` };
  }
}

(async () => {
  console.log(`[monitor] ${new Date().toLocaleTimeString('zh-CN', { hour12: false })} 静默实验开始: 服务器零接触, 本机每 5 分钟探活, 最长 ${maxMinutes} 分钟`);
  for (let i = 0; i * 5 <= maxMinutes; i++) {
    const r = await probeAlive();
    const elapsed = Math.round((Date.now() - t0) / 60000);
    console.log(`[monitor] +${elapsed}min ${r.alive ? 'ALIVE' : r.alive === false ? 'DEAD' : 'NET?'} (${r.brief})`);
    if (r.alive === false) {
      console.log(`[monitor-RESULT] 会话存活 ${elapsed} 分钟后死亡 (期间服务器零接触)`);
      process.exit(1);
    }
    if (i * 5 >= maxMinutes) break;
    await new Promise((r2) => setTimeout(r2, INTERVAL));
  }
  console.log(`[monitor-RESULT] 会话存活超过 ${maxMinutes} 分钟仍未死亡 (服务器零接触) — 服务器使用即触发器的强证据`);
  process.exit(0);
})();

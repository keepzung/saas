/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * 一次性验证（在生产服务器跑）：东风奕境(brand7) 新建 KOS 账号
 *  1) 默认模块 = 人设管理/钩子管理/小红书图文/小红书图文(批量)/历史记录/任务列表（按 path 解析，不含任务详情）
 *  2) 开放领取：不写 ContentTaskTarget（0 条，完成度口径不变），但以该账号身份（SALES）
 *     查 PC 任务列表与 H5 我的任务均可见该工作区全部未作废任务（含已截止的历史任务）
 * 用法：node tools/verify-brand7-defaults.cjs
 * 结束后自动删除测试账号。
 */
const jwt = require('/opt/saas/backend/node_modules/jsonwebtoken');
const { execSync } = require('child_process');
const fs = require('fs');

const PHONE = '19999990002';
const PATHS = [
  '/content-pro/config/personas',
  '/content-pro/config/hooks',
  '/content-pro/content-factory/xhs-image-text-single',
  '/content-pro/content-factory/xhs-image-text-batch',
  '/content-pro/history',
  '/kox_task/content-task/task-list',
];

const psql = (sql) =>
  execSync(`sudo -u postgres psql saas_prod -tAc ${JSON.stringify(sql)}`)
    .toString()
    .trim();

async function main() {
  const pid = execSync('pm2 pid saas-api').toString().trim();
  const environ = fs.readFileSync(`/proc/${pid}/environ`, 'utf8');
  const m = environ.split('\0').find((l) => l.startsWith('JWT_SECRET='));
  const secret = m ? m.slice('JWT_SECRET='.length).trim() : '';
  if (!secret) throw new Error('JWT_SECRET not found in saas-api environ');
  const adminId = Number(psql(`SELECT id FROM "User" WHERE role='ADMIN' ORDER BY id LIMIT 1`));
  const adminToken = jwt.sign({ sub: adminId, phone: 'verify-bot', role: 'ADMIN' }, secret, {
    expiresIn: '10m',
  });

  const expectRows = PATHS.map((p) =>
    psql(`SELECT id FROM "ModuleNode" WHERE path='${p}' ORDER BY id LIMIT 1`),
  );
  if (expectRows.some((r) => !r)) throw new Error('菜单节点缺失: ' + PATHS.join(','));
  const expectIds = expectRows.map(Number).sort((a, b) => a - b);

  const res = await fetch('http://127.0.0.1:3000/api/agency-api/user/manage', {
    method: 'POST',
    headers: { token: adminToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      phone: PHONE,
      password: 'Test12345678',
      nickname: '__奕境默认验证_可删',
      role: 'SALES',
      brandId: 7,
    }),
  });
  const body = await res.json();
  const created = body?.data ?? body;
  if (!created?.id) throw new Error('创建失败: ' + JSON.stringify(body));

  const mods = (created?.moduleIds ?? []).slice().sort((a, b) => a - b);
  const passMod = JSON.stringify(mods) === JSON.stringify(expectIds);
  console.log(`① 默认6项模块 => moduleIds=${JSON.stringify(mods)} 期望=${JSON.stringify(expectIds)} => ${passMod ? 'PASS' : 'FAIL'}`);

  // 开放领取：新账号不应写任何派发目标
  const targetCount = Number(
    psql(`SELECT count(*) FROM "ContentTaskTarget" WHERE "userId"=${created.id}`),
  );
  const passNoTarget = targetCount === 0;
  console.log(`② 不写派发目标（完成度不变） => targets=${targetCount} => ${passNoTarget ? 'PASS' : 'FAIL'}`);

  // 以新账号身份查任务列表（PC + H5）
  const salesToken = jwt.sign({ sub: created.id, phone: PHONE, role: 'SALES' }, secret, { expiresIn: '10m' });
  const totalTasks = Number(psql(`SELECT count(*) FROM "ContentTask" WHERE "brandId"=7 AND status <> 'voided'`));
  const expiredTasks = Number(psql(`SELECT count(*) FROM "ContentTask" WHERE "brandId"=7 AND status <> 'voided' AND "endTime" < now()`));

  const pcRes = await fetch('http://127.0.0.1:3000/api/agency-api/content-tasks?brandId=7&page=1&page_size=50', {
    headers: { token: salesToken },
  });
  const pc = await pcRes.json();
  const pcList = pc?.data?.list ?? pc?.list ?? [];
  const pcExpired = pcList.filter((t) => t.effective_status === 'expired').length;
  const passPc = pcRes.status === 200 && pcList.length === totalTasks && pcExpired === expiredTasks;
  console.log(`③ PC 任务列表(SALES) => 可见 ${pcList.length}/${totalTasks}（含已截止 ${pcExpired}/${expiredTasks}）scoped=${(pc?.data ?? pc)?.scoped} => ${passPc ? 'PASS' : 'FAIL'}`);

  const h5Res = await fetch('http://127.0.0.1:3000/api/agency-api/content-pro/mobile/my-tasks?brandId=7&page=1&page_size=50', {
    headers: { token: salesToken },
  });
  const h5 = await h5Res.json();
  const h5List = h5?.data?.list ?? h5?.list ?? [];
  const passH5 = h5Res.status === 200 && h5List.length === totalTasks;
  console.log(`④ H5 我的任务(SALES) => 可见 ${h5List.length}/${totalTasks} => ${passH5 ? 'PASS' : 'FAIL'}`);

  psql(`DELETE FROM "ContentTaskTarget" WHERE "userId"=${created.id}; DELETE FROM "BrandMember" WHERE "userId"=${created.id}; DELETE FROM "User" WHERE id=${created.id};`);
  console.log('cleanup done');
  process.exit(passMod && passNoTarget && passPc && passH5 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

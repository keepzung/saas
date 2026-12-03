/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * 一次性验证（在生产服务器跑）：东风奕境(brand7) 新建 SALES 账号
 *  1) 默认模块 = 人设管理/钩子管理/小红书图文/小红书图文(批量)/历史记录/任务列表（按 path 解析，不含任务详情）
 *  2) 加入即自动领取该工作区全部未作废任务（userId 维度 ContentTaskTarget）
 * 用法：node tools/verify-brand7-defaults.cjs
 * 结束后自动删除测试账号（ContentTaskTarget + BrandMember + User）。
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
  const token = jwt.sign({ sub: adminId, phone: 'verify-bot', role: 'ADMIN' }, secret, {
    expiresIn: '10m',
  });

  // 期望模块 id（按 path 查 ModuleNode）
  const expectRows = PATHS.map((p) =>
    psql(`SELECT id FROM "ModuleNode" WHERE path='${p}' ORDER BY id LIMIT 1`),
  );
  if (expectRows.some((r) => !r)) throw new Error(`菜单节点缺失: ${PATHS[expectRows.indexOf('')] ?? expectRows.join(',')}`);
  const expectIds = expectRows.map(Number).sort((a, b) => a - b);

  const res = await fetch('http://127.0.0.1:3000/api/agency-api/user/manage', {
    method: 'POST',
    headers: { token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      phone: PHONE,
      password: 'Test12345678',
      nickname: '__奕境默认验证_可删',
      role: 'SALES',
      brandId: 7,
    }),
  });
  const body = await res.json();
  console.log('http status:', res.status);
  const created = body?.data ?? body;
  if (!created?.id) throw new Error('创建失败: ' + JSON.stringify(body));

  const mods = (created?.moduleIds ?? []).slice().sort((a, b) => a - b);
  const passMod = JSON.stringify(mods) === JSON.stringify(expectIds);
  console.log(`moduleIds = ${JSON.stringify(mods)}`);
  console.log(`期望     = ${JSON.stringify(expectIds)}`);
  console.log(`① 默认6项模块 => ${passMod ? 'PASS' : 'FAIL'}`);

  // 自动领取：该用户应有 brand7 全部未作废任务的 target
  const totalTasks = Number(psql(`SELECT count(*) FROM "ContentTask" WHERE "brandId"=7 AND status <> 'voided'`));
  const myTargets = Number(
    psql(`SELECT count(*) FROM "ContentTaskTarget" t JOIN "ContentTask" c ON c.id=t."taskId" WHERE t."userId"=${created.id} AND c."brandId"=7 AND c.status <> 'voided'`),
  );
  const passClaim = myTargets === totalTasks && totalTasks > 0;
  console.log(`② 自动领取 => 用户目标 ${myTargets}/${totalTasks} 个未作废任务 => ${passClaim ? 'PASS' : 'FAIL'}`);

  // 清理（target 由外键级联，显式删一层保险）
  psql(`DELETE FROM "ContentTaskTarget" WHERE "userId"=${created.id}; DELETE FROM "BrandMember" WHERE "userId"=${created.id}; DELETE FROM "User" WHERE id=${created.id};`);
  console.log('cleanup done');
  process.exit(passMod && passClaim ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

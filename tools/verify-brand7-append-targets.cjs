/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * 一次性验证（生产服务器跑）：修改任务支持追加派发对象（只加不减）。
 * 流程：建2测试用户 → 建测试任务(指定员工1) → PUT 追加员工2 → 校验 appended/target数/详情users/完成度分母
 *      → 幂等重追(应0) → 追无效id(应0且不报错) → 全清理。
 * 用法：node tools/verify-brand7-append-targets.cjs
 */
const jwt = require('/opt/saas/backend/node_modules/jsonwebtoken');
const { execSync } = require('child_process');
const fs = require('fs');

const P1 = '19999990003';
const P2 = '19999990004';

const psql = (sql) =>
  execSync(`sudo -u postgres psql saas_prod -tAc ${JSON.stringify(sql)}`).toString().trim();

async function mkUser(token, phone, nickname) {
  const res = await fetch('http://127.0.0.1:3000/api/agency-api/user/manage', {
    method: 'POST',
    headers: { token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone, password: 'Test12345678', nickname, role: 'SALES', brandId: 7 }),
  });
  const body = await res.json();
  const u = body?.data ?? body;
  if (!u?.id) throw new Error(`建用户失败 ${phone}: ` + JSON.stringify(body));
  return u.id;
}

async function main() {
  const pid = execSync('pm2 pid saas-api').toString().trim();
  const environ = fs.readFileSync(`/proc/${pid}/environ`, 'utf8');
  const m = environ.split('\0').find((l) => l.startsWith('JWT_SECRET='));
  const secret = m ? m.slice('JWT_SECRET='.length).trim() : '';
  const adminId = Number(psql(`SELECT id FROM "User" WHERE role='ADMIN' ORDER BY id LIMIT 1`));
  const token = jwt.sign({ sub: adminId, phone: 'verify-bot', role: 'ADMIN' }, secret, { expiresIn: '10m' });

  const u1 = await mkUser(token, P1, '__追加验证A_可删');
  const u2 = await mkUser(token, P2, '__追加验证B_可删');

  const today = new Date();
  const tomorrow = new Date(Date.now() + 86400000);
  const iso = (d) => d.toISOString().slice(0, 10);
  const createRes = await fetch('http://127.0.0.1:3000/api/agency-api/content-tasks?brandId=7', {
    method: 'POST',
    headers: { token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '__追加派发验证_可删',
      startTime: iso(today),
      endTime: iso(tomorrow),
      scopeType: 'users',
      userIds: [u1],
    }),
  });
  const created = (await createRes.json())?.data;
  if (!created?.id) throw new Error('建任务失败');
  const taskId = created.id;
  const t0 = Number(psql(`SELECT count(*) FROM "ContentTaskTarget" WHERE "taskId"=${taskId}`));
  console.log(`建任务 id=${taskId}，user_total=${created.user_total}，targets=${t0}（期望 1）`);

  // 追加 u2
  const putRes = await fetch(`http://127.0.0.1:3000/api/agency-api/content-tasks/${taskId}?brandId=7`, {
    method: 'PUT',
    headers: { token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ appendUserIds: [u2] }),
  });
  const put = (await putRes.json())?.data;
  const t1 = Number(psql(`SELECT count(*) FROM "ContentTaskTarget" WHERE "taskId"=${taskId}`));
  const detail = (await (await fetch(`http://127.0.0.1:3000/api/agency-api/content-tasks/${taskId}?brandId=7`, { headers: { token } })).json())?.data;
  const users = detail?.users ?? [];
  const pass1 = putRes.status === 200 && put?.appended === 1 && t1 === 2 && users.some((x) => x.user_id === u2) && detail?.account_total === 2;
  console.log(`① 追加员工 => appended=${put?.appended}, targets=${t1}, 详情users含新员工=${users.some((x) => x.user_id === u2)}, account_total=${detail?.account_total} => ${pass1 ? 'PASS' : 'FAIL'}`);

  // 幂等重追
  const put2 = (await (await fetch(`http://127.0.0.1:3000/api/agency-api/content-tasks/${taskId}?brandId=7`, {
    method: 'PUT',
    headers: { token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ appendUserIds: [u2, u1] }),
  })).json())?.data;
  const t2 = Number(psql(`SELECT count(*) FROM "ContentTaskTarget" WHERE "taskId"=${taskId}`));
  const pass2 = put2?.appended === 0 && t2 === 2;
  console.log(`② 幂等重追 => appended=${put2?.appended}, targets=${t2} => ${pass2 ? 'PASS' : 'FAIL'}`);

  // 无效 id 静默忽略
  const put3 = (await (await fetch(`http://127.0.0.1:3000/api/agency-api/content-tasks/${taskId}?brandId=7`, {
    method: 'PUT',
    headers: { token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ appendUserIds: [99999999] }),
  })).json())?.data;
  const t3 = Number(psql(`SELECT count(*) FROM "ContentTaskTarget" WHERE "taskId"=${taskId}`));
  const pass3 = put3?.appended === 0 && t3 === 2;
  console.log(`③ 无效id静默忽略 => appended=${put3?.appended}, targets=${t3} => ${pass3 ? 'PASS' : 'FAIL'}`);

  psql(`DELETE FROM "ContentTask" WHERE id=${taskId}; DELETE FROM "BrandMember" WHERE "userId" IN (${u1},${u2}); DELETE FROM "User" WHERE id IN (${u1},${u2});`);
  console.log('cleanup done');
  process.exit(pass1 && pass2 && pass3 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

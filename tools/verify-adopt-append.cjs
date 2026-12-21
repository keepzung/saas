/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * 一次性验证（生产服务器跑）：「新建成员-领养」改为纯追加后，不再删除用户其他工作区成员行。
 * 用 uid1900（__乐允自动授权验证2_可删，19999990113，仅 brand12 行）作靶：
 *   1. 领养式添加到 brand7 → 断言 brand12 行原样保留（id/createdAt 不变）+ 新增 brand7 行
 *   2. 重复添加到 brand12 → 断言仍被 400「已加入当前项目」拦截
 *   3. 清理：删掉验证产生的 brand7 行，恢复原状
 * 用法：node verify-adopt-append.cjs
 */
const jwt = require('/opt/saas/backend/node_modules/jsonwebtoken');
const { execSync } = require('child_process');
const fs = require('fs');

const PHONE = '19999990113';
const psql = (sql) =>
  execSync(`sudo -u postgres psql saas_prod -tAc ${JSON.stringify(sql)}`)
    .toString()
    .trim();
const rows = () =>
  psql(
    `SELECT id,"brandId","roleKey","createdAt" FROM "BrandMember" WHERE "userId"=(SELECT id FROM "User" WHERE phone='${PHONE}') ORDER BY "brandId"`,
  );

async function call(token, body) {
  const res = await fetch('http://127.0.0.1:3000/api/agency-api/user/manage', {
    method: 'POST',
    headers: { token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

async function main() {
  const uid = Number(psql(`SELECT id FROM "User" WHERE phone='${PHONE}'`));
  if (!uid) throw new Error('靶账号不存在，中止（不应新建）');
  const before = rows();
  console.log('before:', before);

  const envFile = fs.readFileSync('/opt/saas/backend/.env', 'utf8');
  const line = envFile.split(/\r?\n/).find((l) => l.startsWith('JWT_SECRET='));
  const secret = line ? line.slice('JWT_SECRET='.length).trim().replace(/^["']|["']$/g, '') : '';
  if (!secret) throw new Error('JWT_SECRET not found');
  const adminId = Number(psql(`SELECT id FROM "User" WHERE role='ADMIN' ORDER BY id LIMIT 1`));
  const token = jwt.sign({ sub: adminId, phone: 'verify-bot', role: 'ADMIN' }, secret, {
    expiresIn: '10m',
  });

  let ok = true;

  // 1) 领养式添加到 brand7（MANAGER → agency_executive）
  const r1 = await call(token, {
    phone: PHONE,
    password: 'MKT2026!',
    nickname: '__乐允自动授权验证2_可删',
    role: 'MANAGER',
    brandId: 7,
  });
  console.log('add brand7 ->', r1.status, JSON.stringify(r1.body).slice(0, 200));
  const after = rows();
  console.log('after :', after);
  const b12 = before.split('\n').find((l) => l.includes('|12|'));
  const a12 = after.split('\n').find((l) => l.includes('|12|'));
  const has7 = after.includes('|7|');
  const pass1 = (r1.body?.code === 0 || r1.body?.code === 100) && b12 === a12 && !!b12 && has7;
  console.log(`① 追加成功且 brand12 行原样保留 => ${pass1 ? 'PASS' : 'FAIL'}`);
  ok = ok && pass1;

  // 2) 重复添加到已加入的 brand12 → 仍应被拦
  const r2 = await call(token, {
    phone: PHONE,
    password: 'MKT2026!',
    role: 'MANAGER',
    brandId: 12,
  });
  const pass2 = r2.status === 400 && JSON.stringify(r2.body).includes('已加入');
  console.log(`② 重复添加仍被拦截(400) => ${pass2 ? 'PASS' : 'FAIL'}  resp=${JSON.stringify(r2.body).slice(0, 120)}`);
  ok = ok && pass2;

  // 3) 清理验证产生的 brand7 行
  psql(`DELETE FROM "BrandMember" WHERE "userId"=${uid} AND "brandId"=7`);
  console.log('cleanup ->', rows());
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  try {
    psql(`DELETE FROM "BrandMember" WHERE "userId"=(SELECT id FROM "User" WHERE phone='${PHONE}') AND "brandId"=7`);
    console.log('cleanup done (after error)');
  } catch (_) {}
  process.exit(1);
});

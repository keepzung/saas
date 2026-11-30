#!/usr/bin/env node
// 乐允(brandId=12) 工作区启用（幂等，可重跑）——2026-11-30
// 定位：乐允=特斯拉的广告代理，独立工作区，工作区内只有内容工厂板块，与特斯拉(6)完全隔离。
// 成员：不自动拉人（2026-11-30 用户拍板：当日镜像的特斯拉(6)成员已全部撤出，
//       之后由 ADMIN 管理员在用户管理里手工添加；加完人重跑本脚本即补菜单授权）。
// 范围：Brand 行 → ADMIN BrandMember → BrandQuota 2000 → 素材类型标签×4
//       → 产品×4（特斯拉车系，初稿占位待官方资料替换）
//       → 创作策略×7（前 5 启用、后 2 备用）→ 合规红线×4 → 菜单授权（仅 m_factory 子树）
// 明确不做：不授 内容创作任务(m_kox_g_task2)/灵感引擎(m_hotspot)；不写特斯拉工作区任何数据；
//          前端品牌化（logo/单 Tab/菜单隐藏）在 frontend/src/config/brands.js + public/images/login/leyun-logo-v2.png
// 用法: node enable-leyun-workspace.js [--dry-run]
const path = require('path');
const fs = require('fs');
const { createRequire } = require('module');

const ROOT = path.resolve(__dirname, '..');
const backendRequire = createRequire(path.join(ROOT, 'backend', 'noop.js'));
const { PrismaClient } = backendRequire('@prisma/client');

const envPath = path.join(ROOT, 'backend', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([\w.]+)\s*=\s*"?([^"\r\n]*)"?\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

const DRY_RUN = process.argv.includes('--dry-run');
const BRAND_ID = 12;
const BRAND_NAME = '乐允（1510）';
const BRAND_SHORT = '乐允';
// 产品树品牌根：资料库「+ 产品线」以品牌根为父节点；无根时产品线会挂到顶层产品下，
// 被后端「产品树最多三级」拒绝（2026-11-30 客户实测新增产品线失败根因）
const PRODUCT_ROOT_NAME = '特斯拉';

// 素材类型标签 ×4（与东风/大众/日产同款基线）
const TYPE_TAGS = ['整车外观', '前排内饰', '用车场景', '默认占位引导'];

// 产品树 ×4 车系（初稿：公开常识整理，不含具体价格/续航/性能数字，待官方资料替换）
const PRODUCTS = [
  {
    name: 'Model 3',
    knowledge: [
      'Model 3：特斯拉中型纯电轿车，主打智能辅助驾驶与极简座舱设计。',
      '整车 OTA 持续更新，常用功能随版本迭代补齐；一体化压铸车身，空间利用率高。',
      '纯电用车成本低，家充通勤成本显著低于同级别燃油车；官方认证二手车体系保值透明。',
    ].join('\n'),
    salesPolicy: '官网统一直营定价，金融与置换权益以官网/交付中心当期政策为准（初稿占位，待官方资料替换）。',
    faq: 'Q: Model 3 适合家用吗？ A: 空间与储物灵活，通勤成本低调教跟手，是家用纯电轿车的常青选择。\nQ: 智能辅助驾驶好用吗？ A: 高速与城市通勤场景有口碑，具体能力以官网当期版本说明为准。',
  },
  {
    name: 'Model Y',
    knowledge: [
      'Model Y：特斯拉中型纯电 SUV，全球销量标杆，家用纯电 SUV 的默认选项之一。',
      '后排空间与后备箱装载能力强，放倒后可形成大容积纯平空间，露营/亲子场景友好。',
      '底盘重心低，操控接近轿车；整车 OTA 与安全配置随版本持续更新。',
    ].join('\n'),
    salesPolicy: '官网统一直营定价，金融与置换权益以官网/交付中心当期政策为准（初稿占位，待官方资料替换）。',
    faq: 'Q: 家里第一台纯电选 Model Y 靠谱吗？ A: 空间、补能网络与保有量都是同级别头部，家用省心。\nQ: 后排坐三个人挤吗？ A: 纯电平台地台平整，中间乘客脚步空间友好。',
  },
  {
    name: 'Model S',
    knowledge: [
      'Model S：特斯拉旗舰纯电轿车，主打性能与长续航标杆表现（具体参数以官网当期公告为准）。',
      '猎装造型低风阻，座舱横屏交互为标志性设计；旗舰定位对应更完整的舒适与性能配置。',
      '适合追求旗舰体验与品牌调性的进阶用户。',
    ].join('\n'),
    salesPolicy: '官网统一直营定价，权益以官网当期政策为准（初稿占位，待官方资料替换）。',
    faq: 'Q: Model S 和 Model 3 怎么选？ A: 要旗舰性能与长续航选 Model S，务实家用选 Model 3。',
  },
  {
    name: 'Model X',
    knowledge: [
      'Model X：特斯拉旗舰纯电 SUV，标志性鹰翼门设计，提供多座布局选择。',
      '大空间+旗舰配置，适合多口之家的进阶换车与商务接待场景。',
      '性能与续航表现处于旗舰水准（具体参数以官网当期公告为准）。',
    ].join('\n'),
    salesPolicy: '官网统一直营定价，权益以官网当期政策为准（初稿占位，待官方资料替换）。',
    faq: 'Q: 鹰翼门实用吗？ A: 侧方窄位取放儿童座椅友好，也是辨识度最高的谈资点。',
  },
];

// 创作策略 ×7（参照东风/大众/日产结构，乐允版初稿；前 5 启用、后 2 备用）
// 注意：特斯拉为直营模式，话术不出现「门店优惠/经销商置换」类表述，引导统一走官网/试驾
const STRATEGIES = [
  {
    name: '从业多年的特斯拉顾问',
    description: '老顾问用多年经验帮纠结油转电的客户算账，重点讲用车成本、智能辅助驾驶和保值透明，把账算明白。',
    persona: ['从业多年的特斯拉顾问，见过各种纠结油转电时机的客户，说话接地气爱算账'],
    sellingPoints: ['纯电通勤成本低于同级燃油车，家充更省', '整车 OTA 常用功能持续补齐，车越开越新', '智能辅助驾驶覆盖高速与城市通勤场景', '直营统一定价，价格透明不用砍价斗智'],
    audience: ['正在纠结油转电时机的换车客户', '看重用车成本与保值透明的务实买家'],
    contentDirections: [{ name: '购车算账', description: '老顾问借具体场景算清油电成本账，自然引导私信咨询' }],
    enabled: true, sort: 1,
  },
  {
    name: '直爽00后特斯拉顾问',
    description: '00后顾问不绕弯子，讲给第一次买纯电的年轻买家，重点讲智能座舱、辅助驾驶和用车成本，直接给结论。',
    persona: ['直爽的00后特斯拉顾问，不绕弯子，一张嘴就是结论'],
    sellingPoints: ['智能座舱交互流畅，语音导航音乐免下手', '辅助驾驶能力覆盖日常通勤，开起来轻松', '纯电用车成本低，家充一晚通勤一周', '直营下单价透明，不玩价格套路'],
    audience: ['第一次买纯电的年轻买家', '科技尝鲜、反感砍价套路的上班族'],
    contentDirections: [{ name: '首购种草', description: '用直接给结论的方式讲清智能与成本，引导私信咨询' }],
    enabled: true, sort: 2,
  },
  {
    name: '专注家庭用车的Model Y派',
    description: '家庭用车体验党讲给多口之家，重点突出 Model Y 的空间、装载和安全，结合全家出行的真实场景。',
    persona: ['专注家庭用车多年的顾问', '自己也是 Model Y 车主，懂带娃出行的痛点'],
    sellingPoints: ['后排纯平地台+大后备箱，婴儿车露营装备都装得下', '重心低操控稳，老人小孩坐得舒服', '整车 OTA 安全配置持续更新', '补能网络覆盖主流长途线路，全家出游不慌'],
    audience: ['多口之家换车用户', '注重空间与安全的二胎家庭', '经常全家自驾游的用户'],
    contentDirections: [{ name: '家庭场景种草', description: '从家庭用车场景切入，突出空间与安全，引导预约试驾' }],
    enabled: true, sort: 3,
  },
  {
    name: '颜值种草的特斯拉女顾问',
    description: '共情型女顾问用女生视角讲给注重设计的购车群体，重点讲车漆配色、极简内饰和出片效果。',
    persona: ['高颜值共情型特斯拉女顾问', '审美在线，懂女生买车时在意的每一个细节'],
    sellingPoints: ['车漆配色选择多，怎么拍都出片', '极简内饰氛围感在线，用料克制高级', '全景视野好，驾驶位看出去通透', '横屏座舱科技感与颜值兼备'],
    audience: ['注重设计与颜值的女性购车群体', '家庭购车决策中的审美担当'],
    contentDirections: [{ name: '颜值种草', description: '用女生视角讲设计细节，种草后引导私信看车' }],
    enabled: true, sort: 4,
  },
  {
    name: '资深交付中心店长',
    description: '体验分享官用算账方式讲给首次到访试驾的用户，重点算清用车成本、权益和交付流程，说明这台车买得值。',
    persona: ['资深交付中心店长，体验分享官，最会帮第一次到访的用户算总账'],
    sellingPoints: ['直营定价透明，官网下单到店交付流程省心', '金融方案灵活，月供压力可控', '试驾预约一条龙，上门/到店都方便', '首任车主权益清单帮你列全'],
    audience: ['第一次到访试驾的用户', '从燃油车考虑换电的用户'],
    contentDirections: [{ name: '购车算账', description: '店长帮用户算总账，讲清买得值，引导预约试驾' }],
    enabled: true, sort: 5,
  },
  {
    name: '补能体验官',
    description: '长途补能规划师讲给有里程焦虑的用户，重点讲补能网络布局与长途出行体验。',
    persona: ['长途补能规划师，节假日长途实测经验丰富'],
    sellingPoints: ['超充网络覆盖主流长途线路', '补能节奏与咖啡休息天然契合', '家充+超充组合，日常长途两头都不慌', '充电体验一体化，导航自动规划补能点'],
    audience: ['有里程焦虑的观望用户', '常跑长途的自驾爱好者'],
    contentDirections: [{ name: '补能体验', description: '用长途实测场景讲补能网络，打消焦虑引导试驾' }],
    enabled: false, sort: 6,
  },
  {
    name: '科技极客派',
    description: '科技极客讲给尝鲜型用户，重点讲整车 OTA、智能座舱的持续进化体验。',
    persona: ['科技极客型顾问，OTA 每个版本都第一时间研究'],
    sellingPoints: ['整车 OTA 常用功能持续进化，车越开越新', '智能座舱交互流畅，语音免下手', '辅助驾驶能力随版本迭代增强', '一体化压铸+纯电平台，产品逻辑自洽'],
    audience: ['科技尝鲜型用户', '看重软件体验的数码爱好者'],
    contentDirections: [{ name: '科技体验', description: '用版本更新故事讲持续进化，引导预约体验' }],
    enabled: false, sort: 7,
  },
];

// 合规红线规则 ×4（通用，与其他工作区同款基线）
const COMPLIANCE_RULES = [
  {
    name: '广告法绝对化用语',
    pattern: '/(最好|最佳|最优|最强|第一(?!次|性|步|时间|人称|季度|个月)|顶级|绝对|百分百|全网最低|史上最|无人能比)/',
    action: 'block',
    replyHint: '',
  },
  {
    name: '权威背书违规',
    pattern: '国家级,国家认证,官方推荐,质检认定',
    action: 'flag',
    replyHint: '',
  },
  {
    name: '夸大承诺',
    pattern: '稳赚,必买,闭眼入,无条件退款',
    action: 'flag',
    replyHint: '',
  },
  {
    name: '价格违规表述',
    pattern: '/(低价|降价|优惠)\\s*[0-9]*\\s*(万|元)起?(?!以官网)/',
    action: 'flag',
    replyHint: '具体价格以官网当期政策为准，我可以帮您算用车成本账',
  },
];

const prisma = new PrismaClient();

async function ensureBrand() {
  // 同名但 id 不符 = 配置错位，直接报错；id=12 已存在但名字是旧名 = 改名（2026-11-30 定名「乐允（1510）」）
  const sameName = await prisma.brand.findFirst({ where: { name: BRAND_NAME } });
  if (sameName && sameName.id !== BRAND_ID) {
    throw new Error(`发现同名品牌但 id=${sameName.id} ≠ ${BRAND_ID}，前端配置按 12 写死，请先人工核对`);
  }
  const byId = await prisma.brand.findUnique({ where: { id: BRAND_ID } });
  if (byId) {
    if (byId.name !== BRAND_NAME) {
      if (!DRY_RUN) await prisma.brand.update({ where: { id: BRAND_ID }, data: { name: BRAND_NAME } });
      console.log(`brand ${BRAND_ID} 改名: ${byId.name} → ${BRAND_NAME}`);
    } else {
      console.log(`brand ${BRAND_ID} 已存在: ${BRAND_NAME}`);
    }
    return;
  }
  const company = await prisma.company.findFirst({ orderBy: { id: 'asc' } });
  if (!company) throw new Error('no company row found');
  if (!DRY_RUN) {
    await prisma.brand.create({ data: { id: BRAND_ID, name: BRAND_NAME, companyId: company.id, status: 1 } });
  }
  console.log(`brand ${BRAND_ID} 创建: ${BRAND_NAME}（companyId=${company.id}）`);
}

async function ensureMembers() {
  // 只确保超管 ADMIN 在区内；业务成员由管理员在用户管理手工添加（加人后重跑本脚本补菜单授权）
  let created = 0;
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN' }, select: { id: true } });
  for (const u of admins) {
    const exist = await prisma.brandMember.findFirst({ where: { brandId: BRAND_ID, userId: u.id, roleKey: 'ADMIN' } });
    if (exist) continue;
    if (!DRY_RUN) await prisma.brandMember.create({ data: { brandId: BRAND_ID, userId: u.id, roleKey: 'ADMIN' } });
    created += 1;
  }
  console.log(`BrandMember: ADMIN ${admins.length} 人，新建 ${created} 条（业务成员由管理员手工添加）`);
}

async function main() {
  console.log(`乐允(brand ${BRAND_ID}) 工作区启用${DRY_RUN ? '（dry-run，不写库）' : ''}`);

  // ── 1. ModuleNode：m_factory 必须已存在（update-content-menu.js 已在线上跑过）──
  const factory = await prisma.moduleNode.findUnique({ where: { key: 'm_factory' } });
  if (!factory) throw new Error('ModuleNode 缺失：m_factory（先跑 data-import/update-content-menu.js）');

  // ── 2. Brand 行 + 成员 ───────────────────────────────────────────
  await ensureBrand();
  await ensureMembers();

  // ── 3. 算力池 ───────────────────────────────────────────────────
  if (!DRY_RUN) {
    await prisma.brandQuota.upsert({
      where: { brandId: BRAND_ID },
      create: { brandId: BRAND_ID, total: Number(process.env.BRAND_QUOTA_DEFAULT ?? 2000), used: 0 },
      update: {},
    });
  }
  console.log('算力池: 2000（已存在则不动）');

  // ── 4. 素材类型标签 ×4 ─────────────────────────────────────────
  for (const name of TYPE_TAGS) {
    const exist = await prisma.materialTypeTag.findFirst({ where: { brandId: BRAND_ID, name } });
    if (exist) continue;
    if (!DRY_RUN) await prisma.materialTypeTag.create({ data: { brandId: BRAND_ID, name } });
  }
  console.log(`素材类型标签: ${TYPE_TAGS.length} 个`);

  // ── 5. 产品树 ×4 车系（初稿占位）─────────────────────────────────
  let prodNew = 0, prodSkip = 0;
  for (const p of PRODUCTS) {
    const exist = await prisma.product.findFirst({ where: { brandId: BRAND_ID, name: p.name, parentId: null } });
    if (exist) { prodSkip += 1; continue; }
    if (!DRY_RUN) {
      await prisma.product.create({
        data: {
          brandId: BRAND_ID, name: p.name, displayName: p.name, configType: 'product',
          description: `特斯拉车系（初稿占位：公开资料整理，待官方资料替换）`,
          knowledge: p.knowledge, salesPolicy: p.salesPolicy, faq: p.faq,
        },
      });
    }
    prodNew += 1;
  }
  console.log(`产品树: 新建 ${prodNew} 个车系，已存在跳过 ${prodSkip} 个（共 ${PRODUCTS.length}）`);

  // ── 5.5 品牌根节点 + 顶层散节点挂靠 ──────────────────────────────
  let root = await prisma.product.findFirst({ where: { brandId: BRAND_ID, configType: 'brand' } });
  if (!root) {
    if (!DRY_RUN) {
      root = await prisma.product.create({
        data: {
          brandId: BRAND_ID, name: PRODUCT_ROOT_NAME, displayName: PRODUCT_ROOT_NAME,
          configType: 'brand', sort: 1,
          description: '品牌根节点（产品线/产品的上级挂靠节点）',
        },
      });
    }
    console.log(`产品树: 品牌根创建「${PRODUCT_ROOT_NAME}」`);
  } else {
    console.log(`产品树: 品牌根已存在「${root.name}」`);
  }
  const orphans = await prisma.product.findMany({
    where: { brandId: BRAND_ID, parentId: null, configType: { not: 'brand' } },
    select: { id: true, name: true },
  });
  let adopted = 0;
  for (const o of orphans) {
    if (!DRY_RUN) await prisma.product.update({ where: { id: o.id }, data: { parentId: root.id } });
    adopted += 1;
  }
  console.log(`产品树: 顶层散节点挂靠品牌根 ${adopted} 个`);

  // ── 6. 创作策略 ×7（按 name 幂等）───────────────────────────────
  let stNew = 0, stSkip = 0;
  for (const s of STRATEGIES) {
    const exist = await prisma.writingStrategy.findFirst({ where: { brandId: BRAND_ID, name: s.name } });
    if (exist) { stSkip += 1; continue; }
    if (!DRY_RUN) {
      await prisma.writingStrategy.create({
        data: {
          brandId: BRAND_ID, name: s.name, description: s.description,
          persona: s.persona, sellingPoints: s.sellingPoints,
          audience: s.audience, contentDirections: s.contentDirections,
          enabled: s.enabled, sort: s.sort,
        },
      });
    }
    stNew += 1;
  }
  console.log(`创作策略: 新建 ${stNew} 条，同名跳过 ${stSkip} 条（共 ${STRATEGIES.length}）`);

  // ── 7. 合规红线规则 ×4（按 name 幂等）───────────────────────────
  let ruleNew = 0, ruleSkip = 0;
  for (const r of COMPLIANCE_RULES) {
    const exist = await prisma.knowledgeRule.findFirst({ where: { brandId: BRAND_ID, category: 'compliance', name: r.name } });
    if (exist) { ruleSkip += 1; continue; }
    if (!DRY_RUN) {
      await prisma.knowledgeRule.create({
        data: { brandId: BRAND_ID, category: 'compliance', name: r.name, pattern: r.pattern, action: r.action, replyHint: r.replyHint || null, enabled: true },
      });
    }
    ruleNew += 1;
  }
  console.log(`合规规则: 新建 ${ruleNew} 条，跳过 ${ruleSkip} 条（共 ${COMPLIANCE_RULES.length}）`);

  // ── 8. 菜单授权：brand 12 全员追加 m_factory 子树（仅内容工厂，不含任务组/灵感引擎）──
  const want = new Set([factory.id]);
  const collect = async (parentId) => {
    const kids = await prisma.moduleNode.findMany({ where: { parentId } });
    for (const k of kids) { want.add(k.id); await collect(k.id); }
  };
  await collect(factory.id);
  const members = await prisma.brandMember.findMany({ where: { brandId: BRAND_ID }, select: { userId: true } });
  let granted = 0;
  for (const m of members) {
    const u = await prisma.user.findUnique({ where: { id: m.userId }, select: { id: true, moduleIds: true } });
    if (!u) continue;
    const missing = [...want].filter((id) => !u.moduleIds.includes(id));
    if (!missing.length) continue;
    granted += 1;
    if (!DRY_RUN) {
      await prisma.user.update({ where: { id: u.id }, data: { moduleIds: { push: missing } } });
    }
  }
  console.log(`菜单授权: brand ${BRAND_ID} 成员 ${members.length} 人，补授权 ${granted} 人（菜单节点 ${want.size} 个，仅 m_factory）`);

  console.log(DRY_RUN ? 'dry-run 完成，未写库' : '启用完成');
}

main()
  .catch((e) => { console.error('failed:', e.message ?? e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());

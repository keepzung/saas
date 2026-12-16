#!/usr/bin/env node
// 乐允(brand12)策略「笔记选题/细分人群」两列回填（12-16 需求：生成笔记文末自动带 #选题 #人群 话题标签）
// 数据源：《特斯拉AI项目台账.xlsx》「笔记投喂表（选题）」（用户 12-16 提供的规划表原始文件，逐字口径）
// 修正项：
//  ① 新批策略（83-104）audience 多为空或脏（把“策略名(痛点描述)”整段塞进人群列）→ 按规划表口径写纯人群值
//  ② topic（笔记选题）按规划表「笔记选题」列逐字（week2: model Y颜色互动/低首付算账类清单/12月政策新鲜出炉；
//     week3: Model Y 产品力种草/品牌/行业热点/12月价格与国补落地价/首付月供与低门槛提车）
// ③ 旧批 57-82 的 audience 本就干净（如“正在纠结油转电时机的换车客户”），不动；topic 未在规划表中，留空团队可后补
// 幂等可重跑；管理页表单随时可改
const path = require('path');
const { createRequire } = require('module');
const backendReq = createRequire(path.join(__dirname, '..', 'backend', 'package.json'));
const { PrismaClient } = backendReq('@prisma/client');

const BRAND_ID = 12;

// id → { topic: 笔记选题, audience: 细分人群[] }；audience=null 表示不动现值
// 值=《特斯拉AI项目台账.xlsx》「笔记投喂表（选题）」逐字口径（12-16 用户提供原始文件后校准）
const MAP = {
  83: { topic: 'model Y颜色互动', audience: ['女生准车主', '男生准车主', '夫妻共同选车'] },
  84: { topic: '低首付算账类清单', audience: ['预算有限、想低压力提车的意向用户'] },
  85: { topic: 'model Y颜色互动', audience: ['女生准车主'] },
  86: { topic: 'model Y颜色互动', audience: ['男生准车主'] },
  87: { topic: 'model Y颜色互动', audience: ['夫妻共同选车'] },
  88: { topic: '低首付算账类清单', audience: ['首台电车、首付5W以内的年轻人'] },
  89: { topic: '低首付算账类清单', audience: ['置换老油车、首付10w人群'] },
  90: { topic: '低首付算账类清单', audience: ['家庭增购/换车、首付15w人群'] },
  91: { topic: '低首付算账类清单', audience: ['日通勤XXX公里人群'] },
  92: { topic: '12月政策新鲜出炉', audience: ['纠结党（持续观望，蹲新政策）'] },
  93: { topic: '12月政策新鲜出炉', audience: ['近期计划下定、对比新旧政策的准车主'] },
  94: { topic: 'model Y颜色互动', audience: ['女生准车主'] },
  95: { topic: 'Model Y 产品力种草', audience: ['女生准车主'] },
  96: { topic: 'Model Y 产品力种草', audience: ['男生准车主'] },
  97: { topic: '12月价格与国补落地价', audience: ['价格敏感型年底在观望用户'] },
  98: { topic: '12月价格与国补落地价', audience: ['想赶上年底补贴末班车的人群'] },
  99: { topic: '12月价格与国补落地价', audience: ['旧车置换、报废用户'] },
  100: { topic: '品牌/行业热点', audience: ['养宠模式'] },
  101: { topic: '品牌/行业热点', audience: ['生化防御模式'] },
  102: { topic: '首付月供与低门槛提车', audience: ['预算有限、首付5万以内的年轻人'] },
  103: { topic: '首付月供与低门槛提车', audience: ['不懂车的购车新手'] },
  104: { topic: '首付月供与低门槛提车', audience: ['想换车的二胎家庭'] },
  // 旧批顾问/对比测评系列：规划表无对应行，topic 留空（表单可补），audience 保持现值（已是干净人群）
};

(async () => {
  const prisma = new PrismaClient();
  try {
    const rows = await prisma.writingStrategy.findMany({
      where: { brandId: BRAND_ID },
      select: { id: true, name: true },
    });
    let updated = 0;
    const unknown = [];
    for (const r of rows) {
      const m = MAP[r.id];
      if (!m) continue;
      const data = { topic: m.topic };
      if (m.audience) data.audience = m.audience;
      await prisma.writingStrategy.update({ where: { id: r.id }, data });
      updated += 1;
    }
    for (const r of rows) if (!MAP[r.id] && r.id !== 105) unknown.push(`${r.id} ${r.name}`);
    console.log(`brand${BRAND_ID}: 回填 ${updated} 条（topic 全带 + 新批 audience 修正）`);
    if (unknown.length) console.log(`不在名单（audience/topic 均未动）:\n${unknown.join('\n')}`);
  } finally {
    await prisma.$disconnect();
  }
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});

#!/usr/bin/env node
// 《AI笔记选题类型》Excel → PartnerPushTopicRule 底表 + 回填 PartnerPushNote 选题/人群标签
// 用法: node tools/import-ai-topic-rules.cjs <xlsx绝对路径>   （服务器 /opt/saas 下运行；幂等可重跑，底表更新后再跑即可）
// 列: 序号|日期|负责人|账号|笔记目标|笔记选题|细分人群|痛点角度|笔记类型|笔记标题|笔记正文|话题词
// 人群清洗: 去 ①②③ 前缀、只取首行（个别行带 - Model Y L 换行后缀）
const path = require('path');
const { createRequire } = require('module');
const backendReq = createRequire(path.join(__dirname, '..', 'backend', 'package.json'));
const { PrismaClient } = backendReq('@prisma/client');
const XLSX = createRequire(path.join(__dirname, 'noop.js'))(
  path.join(__dirname, '..', 'frontend', 'node_modules', 'xlsx'),
);

const BRAND_ID = 6;
const FILE = process.argv[2];
if (!FILE) {
  console.error('用法: node tools/import-ai-topic-rules.cjs <xlsx路径>');
  process.exit(1);
}

const cleanAudience = (v) =>
  String(v ?? '')
    .replace(/^[①②③④⑤⑥⑦⑧⑨⑩⑪⑫]/, '')
    .split(/\r?\n/)[0]
    .trim() || null;

(async () => {
  const prisma = new PrismaClient();
  try {
    const wb = XLSX.readFile(FILE);
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const arr = XLSX.utils.sheet_to_json(sheet, { header: 1 });
    const head = arr[0].map((h) => String(h ?? '').trim());
    const col = (name) => head.findIndex((h) => h === name || h.startsWith(name));
    const cTopic = col('笔记选题');
    const cAud = col('细分人群');
    const cGoal = col('笔记目标');
    const cForm = col('笔记类型');
    const cTitle = col('笔记标题');
    if (cTopic < 0 || cTitle < 0) throw new Error(`表头缺列: ${head.join('|')}`);

    const rules = arr
      .slice(1)
      .filter((r) => r[cTitle] && String(r[cTopic] ?? '').trim())
      .map((r) => ({
        title: String(r[cTitle]).trim(),
        topic: String(r[cTopic]).trim(),
        audience: cleanAudience(r[cAud]),
        noteGoal: String(r[cGoal] ?? '').trim() || null,
        contentForm: String(r[cForm] ?? '').trim() || null,
      }));
    console.log(`Excel 解析: ${rules.length} 条规则（标题去重后 ${new Set(rules.map((x) => x.title)).size}）`);

    for (const r of rules) {
      await prisma.partnerPushTopicRule.upsert({
        where: { brandId_title: { brandId: BRAND_ID, title: r.title } },
        update: { topic: r.topic, audience: r.audience, noteGoal: r.noteGoal, contentForm: r.contentForm },
        create: { brandId: BRAND_ID, ...r },
      });
    }
    console.log(`底表落库: ${rules.length} 条`);

    // 回填推送行标签（底表为权威源，已打标行也按底表刷新；未匹配行不动）
    const byExact = new Map(rules.map((r) => [r.title, r]));
    const norm = (s) => String(s ?? '').replace(/\s+/g, '').toLowerCase();
    const byNorm = new Map(rules.map((r) => [norm(r.title), r]));
    const rows = await prisma.partnerPushNote.findMany({
      where: { brandId: BRAND_ID },
      select: { id: true, title: true },
    });
    let tagged = 0;
    const missed = [];
    for (const row of rows) {
      const t = row.title ?? '';
      const rule = byExact.get(t) ?? byNorm.get(norm(t));
      if (!rule) {
        missed.push(t);
        continue;
      }
      await prisma.partnerPushNote.update({
        where: { id: row.id },
        data: {
          topicTags: [rule.topic],
          audienceTags: rule.audience ? [rule.audience] : [],
        },
      });
      tagged += 1;
    }
    console.log(`回填完成: 命中 ${tagged}/${rows.length}，未匹配 ${missed.length} 条（不在本底表的内容批次，保持未分类）`);
    if (missed.length && process.argv.includes('-v')) console.log(missed.map((t) => `  - ${t}`).join('\n'));
  } finally {
    await prisma.$disconnect();
  }
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});

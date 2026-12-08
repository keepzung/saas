#!/usr/bin/env node
// 乐允(brand12) 内容生产策略补充导入（幂等，可重跑）——2026-12-09
// 来源：saas/leyun/chuangzuo.docx（9 条人群/政策创作策略，含描述、格式框定、仿写范文）
// 用法：
//   node import-leyun-strategies.cjs --dry-run                       # 本地解析 docx 预演
//   node import-leyun-strategies.cjs --export-json /tmp/leyun.json   # 解析 docx 并导出 JSON
//   node import-leyun-strategies.cjs --from-json /tmp/leyun.json     # 从 JSON 幂等导入数据库
//   node import-leyun-strategies.cjs                                 # 直接解析 docx 并导入数据库

const path = require('path');
const fs = require('fs');
const os = require('os');
const { execSync } = require('child_process');
const { createRequire } = require('module');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_DOCX = path.join(ROOT, 'leyun', 'chuangzuo.docx');
const BRAND_ID = 12;

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const getArg = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : null;
};
const EXPORT_JSON = getArg('--export-json');
const FROM_JSON = getArg('--from-json');
const DOCX_PATH = getArg('--docx') || DEFAULT_DOCX;

function decodeXml(s) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function readDocxParagraphs(docxPath) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'leyun_docx_'));
  try {
    execSync(`unzip -q "${docxPath}" -d "${tmp}"`);
    const xml = fs.readFileSync(path.join(tmp, 'word', 'document.xml'), 'utf8');
    const bodyMatch = xml.match(/<w:body>([\s\S]*)<\/w:body>/);
    const body = bodyMatch ? bodyMatch[1] : xml;
    const paras = body.match(/<w:p[\s>][\s\S]*?<\/w:p>/g) || [];
    return paras
      .map((p) => {
        const txt = [...p.matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)].map((m) => m[1]).join('');
        return decodeXml(txt).trim();
      })
      .filter(Boolean);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function parseStrategiesFromParagraphs(lines) {
  // 按「创作N」分块
  const blocks = [];
  let cur = null;
  for (const line of lines) {
    if (/^创作\s*\d+$/.test(line)) {
      if (cur) blocks.push(cur);
      cur = { marker: line, lines: [] };
    } else if (cur) {
      cur.lines.push(line);
    }
  }
  if (cur) blocks.push(cur);

  return blocks.map((b) => {
    let section = null;
    let name = '';
    let description = '';
    let formatText = '';
    let sampleTitle = '';
    const sampleBody = [];

    for (const raw of b.lines) {
      const mName = raw.match(/^策略名称[：:]?\s*(.*)$/);
      const mDesc = raw.match(/^描述[：:]?\s*(.*)$/);
      const mFmt = raw.match(/^内容格式[：:]?\s*(.*)$/);
      const mSample = raw.match(/^范文[：:]?\s*(.*)$/);
      const mTitle = raw.match(/^标题[：:]?\s*(.*)$/);
      const mBody = raw.match(/^正文[：:]?\s*(.*)$/);

      if (section !== 'body' && mName) {
        section = 'name';
        if (mName[1]) name = mName[1].trim();
        continue;
      }
      if (section !== 'body' && mDesc) {
        section = 'desc';
        if (mDesc[1]) description = mDesc[1].trim();
        continue;
      }
      if (section !== 'body' && mFmt) {
        section = 'fmt';
        if (mFmt[1]) formatText = mFmt[1].trim();
        continue;
      }
      if (section !== 'body' && mSample) {
        section = 'sample';
        continue;
      }
      if (section !== 'body' && mTitle) {
        section = 'title';
        if (mTitle[1]) sampleTitle = mTitle[1].trim();
        continue;
      }
      if (section !== 'body' && mBody) {
        section = 'body';
        if (mBody[1]) sampleBody.push(mBody[1].trim());
        continue;
      }

      if (section === 'name') name = name ? `${name} ${raw}` : raw;
      else if (section === 'desc') description = description ? `${description}\n${raw}` : raw;
      else if (section === 'fmt') formatText = formatText ? `${formatText}\n${raw}` : raw;
      else if (section === 'title') sampleTitle = sampleTitle ? `${sampleTitle} ${raw}` : raw;
      else if (section === 'body') sampleBody.push(raw);
    }

    if (!name || !sampleTitle || !sampleBody.length) {
      throw new Error(`解析失败(${b.marker}): name=${name}, title=${sampleTitle}, bodyLines=${sampleBody.length}`);
    }

    return {
      name,
      description,
      formatText,
      // description 不直接进 LLM prompt，将「人群 + 关注点」同步写入 audience 以便写作时精准命中
      audience: [description ? `${name}（${description}）` : name],
      sampleNotes: [
        {
          title: sampleTitle,
          content: sampleBody.join('\n'),
        },
      ],
    };
  });
}

async function main() {
  const items = FROM_JSON
    ? JSON.parse(fs.readFileSync(FROM_JSON, 'utf8'))
    : parseStrategiesFromParagraphs(readDocxParagraphs(DOCX_PATH));

  console.log(`解析完成，共 ${items.length} 条策略：`);
  items.forEach((it, idx) => {
    const body = it.sampleNotes[0].content;
    console.log(
      `  [${idx + 1}] ${it.name} | 格式: ${it.formatText} | 范文标题: ${it.sampleNotes[0].title} (${body.length}字)`,
    );
    console.log(`      描述: ${it.description}`);
  });

  if (EXPORT_JSON) {
    fs.writeFileSync(EXPORT_JSON, JSON.stringify(items, null, 2), 'utf8');
    console.log(`已导出 JSON -> ${EXPORT_JSON}`);
    if (DRY_RUN) return;
  }

  if (DRY_RUN) {
    console.log('--dry-run 模式，未写库。');
    return;
  }

  const envPath = path.join(ROOT, 'backend', '.env');
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([\w.]+)\s*=\s*"?([^"\r\n]*)"?\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
    }
  }

  const backendRequire = createRequire(path.join(ROOT, 'backend', 'noop.js'));
  const { PrismaClient } = backendRequire('@prisma/client');
  const prisma = new PrismaClient();

  try {
    let created = 0;
    let updated = 0;
    for (const it of items) {
      const existing = await prisma.writingStrategy.findFirst({
        where: { brandId: BRAND_ID, name: it.name },
      });
      const payload = {
        description: it.description,
        formatText: it.formatText,
        audience: it.audience,
        sampleNotes: it.sampleNotes,
      };
      if (existing) {
        await prisma.writingStrategy.update({
          where: { id: existing.id },
          data: payload,
        });
        updated++;
        console.log(`  UPDATE id=${existing.id} ${it.name}`);
      } else {
        const row = await prisma.writingStrategy.create({
          data: {
            brandId: BRAND_ID,
            name: it.name,
            ...payload,
            mode: 'open',
            enabled: true,
            sort: 99,
            persona: [],
            sellingPoints: [],
            contentDirections: [],
            requiredTags: [],
            tone: [],
            visual: { mode: 'random', count: 4, setId: null, slots: [] },
            boundProductIds: [],
          },
        });
        created++;
        console.log(`  CREATE id=${row.id} ${it.name}`);
      }
    }
    const total = await prisma.writingStrategy.count({ where: { brandId: BRAND_ID } });
    console.log(`导入完成：新增 ${created} 条，更新 ${updated} 条；brand=${BRAND_ID} 策略总数=${total}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

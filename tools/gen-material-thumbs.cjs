#!/usr/bin/env node
/**
 * 存量素材缩略图批量生成：遍历 backend/uploads/**/*.{jpg,jpeg,png,webp}，
 * 为缺失的生成 xxx_thumb.webp（宽480 q78，与上传接口 writeThumb 同规格）。
 * 幂等可重跑；并发 4 适配 2 核小机。
 *
 * 用法（服务器）：node tools/gen-material-thumbs.cjs [--dry]
 */
const { join, resolve } = require('path');
const fs = require('fs');

function loadSharp() {
  for (const p of [join(__dirname, '..', 'backend', 'node_modules', 'sharp'), 'sharp']) {
    try { return require(p); } catch { /* 下一个 */ }
  }
  console.error('找不到 sharp，请先在 backend/ 下 npm install');
  process.exit(1);
}

const ROOT = resolve(__dirname, '..', 'backend', 'uploads');
const DRY = process.argv.includes('--dry');
const IMG_RE = /\.(jpe?g|png|webp)$/i;

function* walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const p = join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) yield* walk(p);
    else if (IMG_RE.test(name) && !/_thumb\.webp$/i.test(name)) yield p;
  }
}

(async () => {
  const sharp = loadSharp();
  const files = [...walk(ROOT)];
  console.log(`素材图片 ${files.length} 张，开始${DRY ? '（dry 模式）' : ''}生成缩略图…`);
  let done = 0, skip = 0, fail = 0;
  const t0 = Date.now();

  const queue = [...files];
  async function worker() {
    while (queue.length) {
      const p = queue.shift();
      const thumb = p.replace(/\.[^.]+$/, '') + '_thumb.webp';
      if (fs.existsSync(thumb)) { skip++; continue; }
      try {
        if (!DRY) {
          await sharp(p).rotate().resize({ width: 480, withoutEnlargement: true })
            .webp({ quality: 78 }).toFile(thumb);
        }
        done++;
      } catch (e) {
        fail++;
        console.error(`失败 ${p}: ${e.message}`);
      }
      if ((done + skip) % 200 === 0) console.log(`  进度 ${done + skip}/${files.length}`);
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  console.log(`完成：新生成 ${done}，已存在跳过 ${skip}，失败 ${fail}，耗时 ${((Date.now() - t0) / 1000).toFixed(0)}s`);
})();

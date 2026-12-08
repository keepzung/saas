// 海报渲染共享模块：字体/特效字/换行/图层绘制 —— CoverEditor（压字/AI海报/模板页签）
// 与 PosterTemplateView（后台模板编辑器）共用。所有坐标/尺寸均为相对值，
// 预览 540×720 与导出 1080×1440 等比缩放共用同一套绘制函数。

// ── 字体（压字 / AI 海报 / 模板文字层共用）：含手写体；霞鹜文楷为本地自托管 webfont ──
export const FONT_OPTIONS = [
  { label: '默认雅黑', value: '"Microsoft YaHei"' },
  { label: '楷体（手写感）', value: 'KaiTi, STKaiti' },
  { label: '华文行楷（手写）', value: 'STXingkai, KaiTi' },
  { label: '霞鹜文楷（手写）', value: '"LXGW WenKai", KaiTi' },
  { label: '隶书', value: 'LiSu, KaiTi' },
  { label: '幼圆', value: 'YouYuan, "Microsoft YaHei"' },
  { label: '宋体', value: 'SimSun, serif' },
];

const FONT_CSS = { '"LXGW WenKai", KaiTi': '/fonts/lxgw/lxgwwenkai-bold.css' };
let loadedFontCss = '';

/** 选霞鹜文楷等自托管字体时按需注入 css 并等待字体就绪（幂等） */
export async function ensureFont(family) {
  const href = FONT_CSS[family];
  if (!href || loadedFontCss === href) return;
  loadedFontCss = href;
  await new Promise((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.onload = () => resolve();
    link.onerror = () => resolve();
    document.head.appendChild(link);
    setTimeout(resolve, 5000);
  });
  try {
    await Promise.race([document.fonts.load('700 40px "LXGW WenKai"'), new Promise((r) => setTimeout(r, 4000))]);
  } catch {
    /* 字体加载失败回退系统楷体 */
  }
}

export const fontStr = (size, family) =>
  `${family && family.includes('LXGW') ? 700 : 900} ${size}px ${family || '"PingFang SC", "Microsoft YaHei", sans-serif'}`;

// ── 特效配色默认值（工作区可在 EffectTheme 覆盖）──
export const FX_DEFAULTS = {
  highlight: '#fde047',
  neon: '#22d3ee',
  gold: ['#fff8d6', '#fbbf24', '#d97706'],
  goldStroke: '#78350f',
};

export function hexToRgba(hex, a) {
  const m = String(hex ?? '').replace('#', '');
  const full = m.length === 3 ? m.split('').map((c) => c + c).join('') : m;
  const n = parseInt(full || '000000', 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** 按实际渲染宽度自动换行（中文逐字符装箱） */
export function wrapByMeasure(ctx, text, maxWidth) {
  const chars = Array.from(text);
  const lines = [];
  let cur = '';
  for (const ch of chars) {
    const test = cur + ch;
    if (cur && ctx.measureText(test).width > maxWidth) {
      lines.push(cur);
      cur = ch;
    } else cur = test;
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

export function drawText(ctx, str, x, y, size, color, style) {
  ctx.save();
  ctx.font = `900 ${size}px "PingFang SC", "Microsoft YaHei", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (style === 'stroke') {
    ctx.lineWidth = size / 6;
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineJoin = 'round';
    ctx.strokeText(str, x, y);
  }
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
  ctx.restore();
}

/** 特效字：按样式渲染单行文字（theme = fxTheme 形状，缺省走 FX_DEFAULTS） */
export function paintFx(ctx, str, x, y, size, style, isSub, family, theme) {
  const fx = theme ?? FX_DEFAULTS;
  ctx.save();
  ctx.font = fontStr(size, family);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  switch (style) {
    case 'highlight':
      ctx.fillStyle = isSub ? '#334155' : '#0f172a';
      ctx.fillText(str, x, y);
      break;
    case 'gold': {
      const g = ctx.createLinearGradient(0, y - size * 0.55, 0, y + size * 0.55);
      g.addColorStop(0, fx.gold[0]);
      g.addColorStop(0.45, fx.gold[1]);
      g.addColorStop(1, fx.gold[2]);
      ctx.lineWidth = Math.max(1, size / 12);
      ctx.strokeStyle = hexToRgba(fx.goldStroke, 0.9);
      ctx.lineJoin = 'round';
      ctx.strokeText(str, x, y);
      ctx.fillStyle = g;
      ctx.fillText(str, x, y);
      break;
    }
    case 'shadow3d': {
      ctx.fillStyle = '#475569';
      const depth = Math.max(2, Math.round(size * 0.07));
      for (let i = depth; i >= 1; i--) ctx.fillText(str, x + i, y + i * 0.9);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(str, x, y);
      break;
    }
    case 'neon': {
      ctx.shadowColor = fx.neon;
      ctx.lineWidth = Math.max(1, size / 10);
      ctx.strokeStyle = hexToRgba(fx.neon, 0.85);
      ctx.lineJoin = 'round';
      for (const blur of [size * 0.5, size * 0.28, size * 0.12]) {
        ctx.shadowBlur = blur;
        ctx.fillStyle = '#f0fdff';
        ctx.fillText(str, x, y);
      }
      ctx.shadowBlur = 0;
      ctx.strokeText(str, x, y);
      break;
    }
    case 'hollow':
      ctx.lineWidth = Math.max(1.5, size / 7);
      ctx.strokeStyle = 'rgba(255,255,255,0.96)';
      ctx.lineJoin = 'round';
      ctx.strokeText(str, x, y);
      break;
    case 'stroke':
      ctx.lineWidth = size / 6;
      ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      ctx.lineJoin = 'round';
      ctx.strokeText(str, x, y);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(str, x, y);
      break;
    default:
      ctx.fillStyle = isSub ? '#e2e8f0' : '#ffffff';
      ctx.fillText(str, x, y);
  }
  ctx.restore();
}

/** 图片等比铺满指定矩形（cover 裁剪语义） */
export function drawCoverFit(ctx, img, x, y, w, h) {
  const scale = Math.max(w / img.width, h / img.height);
  const dw = img.width * scale;
  const dh = img.height * scale;
  ctx.drawImage(img, x - dw / 2, y - dh / 2, dw, dh);
}

// ── 图片缓存：大图（AI 生成可达 10MB+）弱网下首次可能失败，自动重试 2 次 ──
const imgCache = new Map();
/** 同步取已缓存的 Image（未缓存返回 null；同步绘制路径用，异步先 loadImage 预热） */
export const getCachedImage = (url) => (url ? imgCache.get(url) ?? null : null);
export function loadImage(url) {
  return new Promise((resolve) => {
    if (!url) return resolve(null);
    if (imgCache.has(url)) return resolve(imgCache.get(url));
    const attempt = (left) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        imgCache.set(url, img);
        resolve(img);
      };
      img.onerror = () => {
        if (left > 0) setTimeout(() => attempt(left - 1), 1500);
        else resolve(null);
      };
      img.src = url;
    };
    attempt(2);
  });
}

// ─────────────────────────────────────────────────────────────────────
// 海报模板图层渲染（后台编辑器与前台套用共用）
// 图层结构（与服务端 normalizeLayers 对齐）：
//   text : { id, kind:'text', label, text, font, size(相对W), color, style, x, y,
//            align, maxWidth(相对W), maxLines, lineHeight, rotation, opacity }
//   image: { id, kind:'image', label, url, dynamic, x, y, w, h, radius(相对W),
//            rotation, opacity, fit }
// ─────────────────────────────────────────────────────────────────────

export const LAYER_TEXT_STYLES = [
  { value: 'plain', label: '纯色' },
  { value: 'stroke', label: '白描边' },
  { value: 'band', label: '色块条' },
  { value: 'highlight', label: '荧光高亮' },
  { value: 'gold', label: '金色大字' },
  { value: 'shadow3d', label: '立体投影' },
  { value: 'neon', label: '霓虹发光' },
  { value: 'hollow', label: '镂空描边' },
];

export const newTextLayer = (over = {}) => ({
  id: `l_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`,
  kind: 'text',
  label: '标题',
  text: '点击编辑文案',
  font: FONT_OPTIONS[0].value,
  size: 0.09,
  color: '#ffffff',
  style: 'plain',
  x: 0.5,
  y: 0.16,
  align: 'center',
  maxWidth: 0.86,
  maxLines: 3,
  lineHeight: 1.3,
  rotation: 0,
  opacity: 1,
  ...over,
});

export const newImageLayer = (over = {}) => ({
  id: `l_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`,
  kind: 'image',
  label: '图片',
  url: '',
  dynamic: false,
  x: 0.5,
  y: 0.62,
  w: 0.72,
  h: 0.36,
  radius: 0.03,
  rotation: 0,
  opacity: 1,
  fit: 'cover',
  ...over,
});

/** 文字层排版：返回 { lines, size, boxW, boxH, lineH }（box 以 (x·W, y·H) 为中心） */
export function layoutTextLayer(ctx, L, W, value) {
  const text = String(value ?? L.text ?? '');
  let size = L.size * W;
  const font = (s) => fontStr(s, L.font);
  ctx.font = font(size);
  let lines = text ? wrapByMeasure(ctx, text, L.maxWidth * W) : [];
  if (lines.length > L.maxLines) {
    size = size * (L.maxLines / lines.length) * 0.96;
    ctx.font = font(size);
    lines = wrapByMeasure(ctx, text, L.maxWidth * W).slice(0, L.maxLines);
  }
  const lineH = size * (L.lineHeight ?? 1.3);
  return { lines, size, lineH, boxW: L.maxWidth * W, boxH: lines.length * lineH, font };
}

/** 计算图层包围盒（编辑器拖拽命中/选中框用；不含旋转） */
export function layerBBox(ctx, L, W, H, value) {
  if (L.kind === 'image') {
    const w = L.w * W;
    const h = L.h * H;
    return { cx: L.x * W, cy: L.y * H, w, h };
  }
  const { lines, size, lineH, boxW, boxH } = layoutTextLayer(ctx, L, W, value);
  let maxLineW = 0;
  ctx.font = fontStr(size, L.font);
  for (const ln of lines) maxLineW = Math.max(maxLineW, ctx.measureText(ln).width);
  return { cx: L.x * W, cy: L.y * H, w: Math.max(maxLineW, size * 1.2) + size * 0.3, h: (boxH || size * 1.2) };
}

/**
 * 渲染整张模板海报（底图/纯色底 + 图层）。
 * opts.bgUrl   底图覆盖（前台 AI 换底图后的地址），缺省用 tpl.backgroundUrl
 * opts.values  { layerId: 文字内容 }（前台用户填的字），缺省用图层默认文案
 * opts.imgMap  { layerId: 图片url }（前台替换的动态图片层）
 * opts.theme   特效配色（EffectTheme），缺省走 FX_DEFAULTS
 */
export async function drawTemplate(ctx, W, H, tpl, opts = {}) {
  const bgUrl = opts.bgUrl ?? tpl.backgroundUrl;
  if (bgUrl) {
    const img = await loadImage(bgUrl);
    if (img) drawCoverFit(ctx, img, W / 2, H / 2, W, H);
    else {
      ctx.fillStyle = tpl.bgColor || '#0f172a';
      ctx.fillRect(0, 0, W, H);
    }
  } else {
    ctx.fillStyle = tpl.bgColor || '#0f172a';
    ctx.fillRect(0, 0, W, H);
  }
  for (const L of Array.isArray(tpl.layers) ? tpl.layers : []) {
    if (L.kind === 'image') {
      const url = opts.imgMap?.[L.id] || L.url;
      if (!url) continue;
      const img = await loadImage(url);
      if (!img) continue;
      const w = L.w * W;
      const h = L.h * H;
      const cx = L.x * W;
      const cy = L.y * H;
      ctx.save();
      ctx.globalAlpha = L.opacity ?? 1;
      ctx.translate(cx, cy);
      if (L.rotation) ctx.rotate((L.rotation * Math.PI) / 180);
      ctx.beginPath();
      const r = Math.max(0, (L.radius ?? 0) * W);
      ctx.roundRect(-w / 2, -h / 2, w, h, r);
      ctx.clip();
      if (L.fit === 'contain') {
        const scale = Math.min(w / img.width, h / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
      } else {
        drawCoverFit(ctx, img, 0, 0, w, h);
      }
      ctx.restore();
      continue;
    }
    // 文字层
    const value = opts.values?.[L.id] ?? L.text;
    const { lines, size, lineH } = layoutTextLayer(ctx, L, W, value);
    if (!lines.length || !lines.some(Boolean)) continue;
    const cx = L.x * W;
    const cy = L.y * H;
    const boxW = L.maxWidth * W;
    const boxH = lines.length * lineH;
    ctx.save();
    ctx.globalAlpha = L.opacity ?? 1;
    ctx.translate(cx, cy);
    if (L.rotation) ctx.rotate((L.rotation * Math.PI) / 180);
    // 每行锚点：对齐方式决定行在 box 内的水平位置
    const anchorX = L.align === 'left' ? -boxW / 2 : L.align === 'right' ? boxW / 2 : 0;
    ctx.textAlign = L.align === 'left' ? 'left' : L.align === 'right' ? 'right' : 'center';
    const prevAlign = ctx.textAlign;
    // 色块条：整块圆角深色底托在文字块后面
    if (L.style === 'band' && lines.length) {
      ctx.save();
      ctx.font = fontStr(size, L.font);
      let maxLineW = 0;
      for (const ln of lines) maxLineW = Math.max(maxLineW, ctx.measureText(ln).width);
      ctx.fillStyle = 'rgba(15,23,42,0.66)';
      const bw = maxLineW + size * 0.9;
      const bh = boxH + size * 0.34;
      ctx.beginPath();
      ctx.roundRect(-bw / 2, -bh / 2, bw, bh, size * 0.16);
      ctx.fill();
      ctx.restore();
    }
    if (L.style === 'highlight') {
      ctx.save();
      ctx.font = fontStr(size, L.font);
      const fx = opts.theme ?? FX_DEFAULTS;
      lines.forEach((ln, i) => {
        if (!ln) return;
        const w = ctx.measureText(ln).width + size * 0.7;
        const y = -boxH / 2 + lineH * (i + 0.5);
        ctx.fillStyle = hexToRgba(fx.highlight, 0.92);
        ctx.beginPath();
        const ax = L.align === 'left' ? anchorX + size * 0.35 : L.align === 'right' ? -w / 2 : -w / 2;
        ctx.roundRect(ax, y - size * 0.56, w, size * 1.12, size * 0.14);
        ctx.fill();
      });
      ctx.restore();
    }
    // 纯色/白描边用图层自己的颜色；特效样式维持各自配色语义
    if (L.style === 'plain') {
      ctx.save();
      ctx.font = fontStr(size, L.font);
      ctx.fillStyle = L.color || '#ffffff';
      ctx.textAlign = prevAlign;
      ctx.textBaseline = 'middle';
      lines.forEach((ln, i) => {
        if (ln) ctx.fillText(ln, anchorX, -boxH / 2 + lineH * (i + 0.5));
      });
      ctx.restore();
    } else {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      lines.forEach((ln, i) => {
        const y = -boxH / 2 + lineH * (i + 0.5);
        if (!ln) return;
        // 特效绘制以中心对齐为锚：left/right 时按行宽偏移
        let px = 0;
        if (L.align !== 'center') {
          ctx.save();
          ctx.font = fontStr(size, L.font);
          const lw = ctx.measureText(ln).width;
          ctx.restore();
          px = L.align === 'left' ? -boxW / 2 + lw / 2 + size * 0.35 : boxW / 2 - lw / 2 - size * 0.35;
        }
        paintFx(ctx, ln, px, y, size, L.style, false, L.font, opts.theme);
      });
    }
    ctx.restore();
  }
}

/** 预取模板用到的全部字体（渲染前调用，保证首帧不缺字） */
export async function ensureTemplateFonts(tpl) {
  const fams = new Set();
  for (const L of Array.isArray(tpl?.layers) ? tpl.layers : []) {
    if (L.kind === 'text' && L.font) fams.add(L.font);
  }
  await Promise.all([...fams].map((f) => ensureFont(f)));
}

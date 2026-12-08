<template>
  <div class="ptt-page">
    <div class="ptt-head">
      <div>
        <div class="ptt-title">海报模板</div>
        <div class="ptt-tip">
          管理员自定义模板：配好底图与文字样式，成员在「小红书图文 → 封面设计 → 模板」里改几个字直接出图。
          文字由本地引擎合成，笔画清晰、永不错字变形。
        </div>
      </div>
      <a-button v-if="canManage" type="primary" @click="openEditor(null)">＋ 新建模板</a-button>
    </div>

    <a-spin :spinning="loading">
      <div v-if="list.length" class="ptt-grid">
        <div v-for="t in list" :key="t.id" class="ptt-card" :class="{ off: !t.enabled }">
          <div class="ptt-cover">
            <img v-if="t.previewUrl" :src="t.previewUrl" />
            <span v-else class="ptt-cover-empty">{{ t.name }}</span>
            <span v-if="t.category" class="ptt-cat">{{ t.category }}</span>
            <span class="ptt-state" :class="t.enabled ? 'on' : ''">{{ t.enabled ? '已启用' : '已停用' }}</span>
          </div>
          <div class="ptt-card-body">
            <div class="ptt-card-name" :title="t.name">{{ t.name }}</div>
            <div class="ptt-card-sub">{{ layerSummary(t) }}</div>
            <div v-if="canManage" class="ptt-card-acts">
              <a @click="openEditor(t)">编辑</a>
              <a @click="toggleEnabled(t)">{{ t.enabled ? '停用' : '启用' }}</a>
              <a @click="moveTpl(t, -1)">↑</a>
              <a @click="moveTpl(t, 1)">↓</a>
              <a-popconfirm title="删除后成员端立即不可见，确定删除？" @confirm="removeTpl(t)">
                <a class="danger">删除</a>
              </a-popconfirm>
            </div>
          </div>
        </div>
      </div>
      <a-empty v-else-if="!loading" description="还没有海报模板" style="padding: 60px 0">
        <a-button v-if="canManage" type="primary" @click="openEditor(null)">创建第一个模板</a-button>
      </a-empty>
    </a-spin>

    <!-- ── 模板编辑器（全屏） ─────────────────────────────────────── -->
    <Teleport to="body">
      <div v-if="draft" class="ptt-editor-mask">
        <div class="ptt-topbar">
          <button class="ptt-back" type="button" @click="closeEditor"><ArrowLeftOutlined /> 返回列表</button>
          <div class="ptt-topbar-name">
            <a-input v-model:value="draft.name" :maxlength="30" placeholder="模板名称（必填）" style="width: 220px" />
            <a-input v-model:value="draft.category" :maxlength="12" placeholder="分类，如：促销" style="width: 130px" />
          </div>
          <a-button type="primary" :loading="saving" @click="saveTpl">保存模板</a-button>
        </div>

        <div class="ptt-body">
          <!-- 左：配置面板 -->
          <div class="ptt-left">
            <!-- 底图 -->
            <div class="ptt-sec-title">底图</div>
            <div class="ptt-bg-row">
              <div class="ptt-bg-thumb" :style="{ background: draft.backgroundUrl ? '#0f172a' : draft.bgColor }">
                <img v-if="draft.backgroundUrl" :src="draft.backgroundUrl" />
                <span v-else>纯色底</span>
              </div>
              <div class="ptt-bg-btns">
                <a-button size="small" @click="openPicker('bg')">素材库选</a-button>
                <a-upload :show-upload-list="false" :custom-request="({ file }) => uploadForBg(file)" accept="image/*">
                  <a-button size="small">上传</a-button>
                </a-upload>
                <a-button size="small" @click="aiOpen = true">AI 生成 ⚡2</a-button>
                <a-button v-if="draft.backgroundUrl" size="small" danger type="text" @click="draft.backgroundUrl = ''">清除</a-button>
              </div>
            </div>
            <div class="ptt-field-row">
              <span class="ptt-field-label">纯色底</span>
              <input type="color" v-model="draft.bgColor" class="ptt-color" />
              <span class="ptt-field-hint">无底图 / 底图加载失败时使用</span>
            </div>
            <div class="ptt-field">
              <div class="ptt-field-label">AI 底图提示词（存进模板，前台「AI 换底图」用；生成不含文字的干净背景）</div>
              <a-textarea v-model:value="draft.scenePrompt" :rows="2" :maxlength="500" placeholder="例如：浅色原木台面，米白简约客厅背景，柔和自然光，画面留出上方三分之一排版标题" />
            </div>
            <div class="ptt-field-row">
              <a-checkbox v-model:checked="draft.allowAiBg">允许成员 AI 换底图（⚡2/次，文字不变）</a-checkbox>
            </div>

            <!-- 图层 -->
            <div class="ptt-sec-title">图层（画布上可拖动位置）</div>
            <div class="ptt-add-row">
              <a-button size="small" @click="addTextLayer">＋ 文字</a-button>
              <a-button size="small" @click="openPicker('newImage')">＋ 贴纸/固定图</a-button>
              <a-button size="small" @click="addDynLayer">＋ 产品图窗</a-button>
            </div>
            <div class="ptt-layers">
              <div
                v-for="(l, i) in draft.layers"
                :key="l.id"
                class="ptt-layer-row"
                :class="{ on: l.id === selId }"
                @click="selId = l.id"
              >
                <span class="ptt-layer-kind" :class="l.kind">{{ l.kind === 'text' ? '字' : l.dynamic ? '窗' : '图' }}</span>
                <span class="ptt-layer-label">{{ l.label || (l.kind === 'text' ? '文字' : '图片') }}</span>
                <span class="ptt-layer-ops">
                  <a @click.stop="moveLayer(i, -1)">↑</a>
                  <a @click.stop="moveLayer(i, 1)">↓</a>
                  <a class="danger" @click.stop="removeLayer(i)">✕</a>
                </span>
              </div>
              <div v-if="!draft.layers.length" class="ptt-layer-empty">还没有图层，先加一个文字图层</div>
            </div>

            <!-- 选中层属性 -->
            <template v-if="selLayer">
              <div class="ptt-sec-title">「{{ selLayer.label }}」属性</div>
              <div class="ptt-props">
                <div class="ptt-field-row">
                  <span class="ptt-field-label">名称</span>
                  <a-input v-model:value="selLayer.label" :maxlength="12" size="small" style="width: 130px" />
                </div>

                <template v-if="selLayer.kind === 'text'">
                  <div class="ptt-field">
                    <div class="ptt-field-label">默认文案</div>
                    <a-textarea v-model:value="selLayer.text" :rows="2" :maxlength="120" placeholder="成员套用模板时看到的初始文字" />
                  </div>
                  <div class="ptt-field-row">
                    <span class="ptt-field-label">字体</span>
                    <a-select v-model:value="selLayer.font" :options="FONT_OPTIONS" size="small" style="width: 160px" />
                  </div>
                  <div class="ptt-field-row">
                    <span class="ptt-field-label">字号</span>
                    <a-slider v-model:value="selLayer.size" :min="0.025" :max="0.25" :step="0.005" style="flex: 1; margin: 0 8px 0" :tip-formatter="(v) => `${Math.round(v * 100)}%宽`" />
                  </div>
                  <div class="ptt-field-row">
                    <span class="ptt-field-label">颜色</span>
                    <input type="color" v-model="selLayer.color" class="ptt-color" />
                    <span class="ptt-field-hint">「纯色」样式生效</span>
                  </div>
                  <div class="ptt-field">
                    <div class="ptt-field-label">文字特效</div>
                    <a-radio-group v-model:value="selLayer.style" size="small" button-style="solid">
                      <a-radio-button v-for="s in LAYER_TEXT_STYLES" :key="s.value" :value="s.value">{{ s.label }}</a-radio-button>
                    </a-radio-group>
                  </div>
                  <div class="ptt-field-row">
                    <span class="ptt-field-label">对齐</span>
                    <a-radio-group v-model:value="selLayer.align" size="small" button-style="solid">
                      <a-radio-button value="left">左</a-radio-button>
                      <a-radio-button value="center">中</a-radio-button>
                      <a-radio-button value="right">右</a-radio-button>
                    </a-radio-group>
                  </div>
                  <div class="ptt-field-row">
                    <span class="ptt-field-label">行宽</span>
                    <a-slider v-model:value="selLayer.maxWidth" :min="0.3" :max="1" :step="0.02" style="flex: 1; margin: 0 8px 0" :tip-formatter="(v) => `${Math.round(v * 100)}%宽`" />
                  </div>
                  <div class="ptt-field-row">
                    <span class="ptt-field-label">最多行</span>
                    <a-input-number v-model:value="selLayer.maxLines" :min="1" :max="6" size="small" style="width: 70px" />
                    <span class="ptt-field-label" style="margin-left: 12px">行距</span>
                    <a-slider v-model:value="selLayer.lineHeight" :min="1" :max="2" :step="0.05" style="flex: 1; margin: 0 0 0 8px" />
                  </div>
                </template>

                <template v-else>
                  <div class="ptt-field-row">
                    <a-checkbox v-model:checked="selLayer.dynamic">产品图窗（成员端可换成本篇图片）</a-checkbox>
                  </div>
                  <div v-if="!selLayer.dynamic" class="ptt-field-row">
                    <span class="ptt-field-label">图片</span>
                    <a-button size="small" @click="openPicker('layer')">素材库选</a-button>
                    <a-upload :show-upload-list="false" :custom-request="({ file }) => uploadForLayer(file)" accept="image/*">
                      <a-button size="small">上传</a-button>
                    </a-upload>
                    <span v-if="selLayer.url" class="ptt-field-hint">已设置</span>
                  </div>
                  <div class="ptt-field-row">
                    <span class="ptt-field-label">宽</span>
                    <a-slider v-model:value="selLayer.w" :min="0.08" :max="1" :step="0.02" style="flex: 1; margin: 0 8px 0" />
                    <span class="ptt-field-label">高</span>
                    <a-slider v-model:value="selLayer.h" :min="0.08" :max="1" :step="0.02" style="flex: 1; margin: 0 0 0 8px" />
                  </div>
                  <div class="ptt-field-row">
                    <span class="ptt-field-label">圆角</span>
                    <a-slider v-model:value="selLayer.radius" :min="0" :max="0.2" :step="0.005" style="flex: 1; margin: 0 8px 0" />
                  </div>
                  <div class="ptt-field-row">
                    <span class="ptt-field-label">填充</span>
                    <a-radio-group v-model:value="selLayer.fit" size="small" button-style="solid">
                      <a-radio-button value="cover">裁剪铺满</a-radio-button>
                      <a-radio-button value="contain">完整显示</a-radio-button>
                    </a-radio-group>
                  </div>
                </template>

                <div class="ptt-field-row">
                  <span class="ptt-field-label">旋转</span>
                  <a-slider v-model:value="selLayer.rotation" :min="-45" :max="45" :step="1" style="flex: 1; margin: 0 8px 0" :tip-formatter="(v) => `${v}°`" />
                </div>
                <div class="ptt-field-row">
                  <span class="ptt-field-label">透明</span>
                  <a-slider v-model:value="selLayer.opacity" :min="0.1" :max="1" :step="0.05" style="flex: 1; margin: 0 8px 0" />
                </div>
              </div>
            </template>
          </div>

          <!-- 右：画布 -->
          <div class="ptt-right">
            <canvas
              ref="editorCanvas"
              width="540"
              height="720"
              class="ptt-canvas"
              @pointerdown="onCanvasDown"
            ></canvas>
            <div class="ptt-canvas-hint">选中图层后可直接拖动调整位置；文字内容在左侧改。</div>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- ── 素材选择 ─────────────────────────────────────────────── -->
    <a-modal
      v-model:open="picker.open"
      :title="pickerTitle"
      width="760px"
      :footer="null"
      @cancel="picker.open = false"
    >
      <div class="ptt-picker-bar">
        <a-input-search v-model:value="picker.keyword" placeholder="搜素材名" style="width: 220px" size="small" @search="loadMaterials(1)" />
        <a-upload :show-upload-list="false" :custom-request="({ file }) => uploadForPicker(file)" accept="image/*">
          <a-button size="small">上传新图</a-button>
        </a-upload>
        <span class="ptt-field-hint">点图即用{{ picker.mode === 'newImage' ? '（新建贴纸图层）' : '' }}</span>
      </div>
      <div class="ptt-picker-grid">
        <div v-for="m in picker.list" :key="m.id" class="ptt-picker-cell" @click="applyPicked(m.url)">
          <img :src="m.url" />
        </div>
        <div v-if="!picker.list.length && !picker.loading" class="ptt-layer-empty" style="grid-column: 1 / -1">素材库暂无图片</div>
      </div>
      <div class="ptt-picker-page">
        <a-button size="small" :disabled="picker.page <= 1" @click="loadMaterials(picker.page - 1)">上一页</a-button>
        <span>第 {{ picker.page }} 页</span>
        <a-button size="small" :disabled="picker.list.length < picker.pageSize" @click="loadMaterials(picker.page + 1)">下一页</a-button>
      </div>
    </a-modal>

    <!-- ── AI 生成底图 ──────────────────────────────────────────── -->
    <a-modal v-model:open="aiOpen" title="AI 生成底图（⚡2 算力）" width="560px" ok-text="生成" :confirm-loading="aiBusy" @ok="genAiBg">
      <a-alert
        type="info"
        show-icon
        message="生成的是不含文字的干净背景图；标题等文字由模板图层本地合成，这正是防错字的做法。"
        style="margin-bottom: 12px"
      />
      <div class="ptt-field">
        <div class="ptt-field-label">底图提示词</div>
        <a-textarea v-model:value="aiPrompt" :rows="3" :maxlength="500" placeholder="描述背景环境、光线、留白位置" />
        <a class="ptt-link" @click="draft && (aiPrompt = draft.scenePrompt || aiPrompt)">带入模板已存的提示词</a>
      </div>
      <div class="ptt-field">
        <div class="ptt-field-label">参考图（产品/场景图，必选）</div>
        <div class="ptt-ai-ref">
          <img v-if="aiRefUrl" :src="aiRefUrl" />
          <a-button v-else size="small" @click="openPicker('ref')">从素材库选</a-button>
          <a v-if="aiRefUrl" @click="aiRefUrl = ''">换一张</a>
        </div>
      </div>
    </a-modal>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { ArrowLeftOutlined } from '@ant-design/icons-vue';
import { message } from 'ant-design-vue';
import { useAuthStore } from '../../stores/auth';
import {
  getMaterialImages,
  uploadMaterialImage,
  generateCoverScene,
  getEffectTheme,
  getPosterTemplates,
  createPosterTemplate,
  updatePosterTemplate,
  deletePosterTemplate,
} from '../../api/contentpro';
import {
  FONT_OPTIONS,
  LAYER_TEXT_STYLES,
  FX_DEFAULTS,
  newTextLayer,
  newImageLayer,
  drawTemplate,
  ensureTemplateFonts,
  loadImage,
  layerBBox,
} from './posterRender';

const auth = useAuthStore();
const brandId = computed(() => auth.currentBrandId ?? 1);

// ── 列表 ──
const loading = ref(false);
const list = ref([]);
const canManage = ref(false);

const layerSummary = (t) => {
  const ls = t.layers ?? [];
  const nText = ls.filter((l) => l.kind === 'text').length;
  const nImg = ls.filter((l) => l.kind === 'image').length;
  return `${nText} 个文字层 · ${nImg} 个图片层${t.allowAiBg ? ' · 支持AI换底图' : ''}`;
};

const load = async () => {
  loading.value = true;
  try {
    const r = await getPosterTemplates({ brandId: brandId.value });
    list.value = r?.list ?? [];
    canManage.value = !!r?.canManage;
  } catch (e) {
    message.error(e?.message ?? '加载失败');
  } finally {
    loading.value = false;
  }
};
onMounted(load);

// ── 特效配色（编辑器预览与前台渲染保持一致）──
const fxTheme = ref({
  highlight: FX_DEFAULTS.highlight,
  neon: FX_DEFAULTS.neon,
  gold: [...FX_DEFAULTS.gold],
  goldStroke: FX_DEFAULTS.goldStroke,
});
const loadTheme = async () => {
  try {
    const cfg = (await getEffectTheme({ brandId: brandId.value }))?.config;
    if (cfg) {
      fxTheme.value = {
        highlight: cfg.highlight || FX_DEFAULTS.highlight,
        neon: cfg.neon || FX_DEFAULTS.neon,
        gold: Array.isArray(cfg.gold) && cfg.gold.length === 3 ? cfg.gold : [...FX_DEFAULTS.gold],
        goldStroke: cfg.goldStroke || FX_DEFAULTS.goldStroke,
      };
    }
  } catch {
    /* 走默认配色 */
  }
};
onMounted(loadTheme);

// ── 编辑器 ──
const draft = ref(null);
const selId = ref(null);
const saving = ref(false);
const editorCanvas = ref(null);
const selLayer = computed(() => (draft.value?.layers ?? []).find((l) => l.id === selId.value) ?? null);

const openEditor = async (t) => {
  draft.value = t
    ? {
        id: t.id,
        name: t.name,
        category: t.category ?? '',
        backgroundUrl: t.backgroundUrl ?? '',
        bgColor: t.bgColor || '#0f172a',
        scenePrompt: t.scenePrompt ?? '',
        allowAiBg: !!t.allowAiBg,
        enabled: t.enabled,
        sort: t.sort,
        layers: JSON.parse(JSON.stringify(t.layers ?? [])),
      }
    : {
        id: null,
        name: '',
        category: '',
        backgroundUrl: '',
        bgColor: '#0f172a',
        scenePrompt: '',
        allowAiBg: false,
        enabled: true,
        sort: 99,
        layers: [newTextLayer({ label: '主标题', text: '主标题文案', size: 0.09, style: 'gold', y: 0.16 })],
      };
  selId.value = draft.value.layers[0]?.id ?? null;
  await nextTick();
  drawEditor();
};

const closeEditor = () => {
  draft.value = null;
  selId.value = null;
};

// ── 图层操作 ──
const addTextLayer = () => {
  const n = (draft.value?.layers ?? []).filter((l) => l.kind === 'text').length;
  const l = newTextLayer({ label: `文字${n + 1}`, y: Math.min(0.9, 0.16 + n * 0.1) });
  draft.value.layers.push(l);
  selId.value = l.id;
  drawEditor();
};
const addDynLayer = () => {
  const l = newImageLayer({ label: '产品图', dynamic: true, url: '' });
  draft.value.layers.push(l);
  selId.value = l.id;
  drawEditor();
};
const removeLayer = (i) => {
  const [removed] = draft.value.layers.splice(i, 1);
  if (selId.value === removed?.id) selId.value = draft.value.layers[0]?.id ?? null;
  drawEditor();
};
const moveLayer = (i, dir) => {
  const ls = draft.value.layers;
  const j = i + dir;
  if (j < 0 || j >= ls.length) return;
  [ls[i], ls[j]] = [ls[j], ls[i]];
  drawEditor();
};

// ── 画布绘制与拖拽 ──
const drawEditor = async () => {
  const canvas = editorCanvas.value;
  if (!canvas || !draft.value) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  await ensureTemplateFonts(draft.value);
  // 预热底图/图片层，避免画布空帧
  const need = [draft.value.backgroundUrl, ...(draft.value.layers ?? []).map((l) => (l.kind === 'image' ? l.url : ''))].filter(Boolean);
  await Promise.all(need.map((u) => loadImage(u)));
  await drawTemplate(ctx, W, H, draft.value, { theme: fxTheme.value });
  // 动态产品窗无默认图：画虚线占位框提示
  for (const l of draft.value.layers ?? []) {
    if (l.kind !== 'image' || !l.dynamic || l.url) continue;
    ctx.save();
    ctx.setLineDash([8, 6]);
    ctx.strokeStyle = 'rgba(52,86,230,0.85)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(l.x * W - (l.w * W) / 2, l.y * H - (l.h * H) / 2, l.w * W, l.h * H, l.radius * W);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(52,86,230,0.9)';
    ctx.font = `600 ${W * 0.032}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${l.label}（成员端放产品图）`, l.x * W, l.y * H);
    ctx.restore();
  }
  // 选中框
  const sel = selLayer.value;
  if (sel) {
    const box = layerBBox(ctx, sel, W, H);
    ctx.save();
    ctx.strokeStyle = '#3456e6';
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 5]);
    ctx.strokeRect(box.cx - box.w / 2 - 4, box.cy - box.h / 2 - 4, box.w + 8, box.h + 8);
    ctx.restore();
  }
};

watch(
  () => [draft.value, selId.value],
  () => drawEditor(),
  { deep: true },
);

const onCanvasDown = (e) => {
  const canvas = e.target;
  const rect = canvas.getBoundingClientRect();
  const px = ((e.clientX - rect.left) / rect.width) * canvas.width;
  const py = ((e.clientY - rect.top) / rect.height) * canvas.height;
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  // 从上层往下找命中图层
  let hit = null;
  for (const l of [...(draft.value?.layers ?? [])].reverse()) {
    const box = layerBBox(ctx, l, W, H);
    const pad = l.kind === 'text' ? 8 : 4;
    if (Math.abs(px - box.cx) <= box.w / 2 + pad && Math.abs(py - box.cy) <= box.h / 2 + pad) {
      hit = l;
      break;
    }
  }
  if (!hit) return;
  selId.value = hit.id;
  const startX = px;
  const startY = py;
  const originX = hit.x;
  const originY = hit.y;
  canvas.setPointerCapture?.(e.pointerId);
  const move = (ev) => {
    const mx = ((ev.clientX - rect.left) / rect.width) * W;
    const my = ((ev.clientY - rect.top) / rect.height) * H;
    hit.x = Math.min(0.98, Math.max(0.02, originX + (mx - startX) / W));
    hit.y = Math.min(0.98, Math.max(0.02, originY + (my - startY) / H));
    drawEditor();
  };
  const up = () => {
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerup', up);
    canvas.removeEventListener('pointercancel', up);
  };
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
};

// ── 保存（含预览图合成上传）──
const saveTpl = async () => {
  const d = draft.value;
  if (!d.name?.trim()) return message.warning('请填写模板名称');
  if (!d.layers.length) return message.warning('至少添加一个图层');
  saving.value = true;
  try {
    // 预览图 = 默认值合成的 540×720 快照
    const pv = document.createElement('canvas');
    pv.width = 540;
    pv.height = 720;
    const pctx = pv.getContext('2d');
    await drawTemplate(pctx, 540, 720, d, { theme: fxTheme.value });
    const dataUrl = pv.toDataURL('image/jpeg', 0.9);
    const blob = await (await fetch(dataUrl)).blob();
    const file = new File([blob], `tpl_${Date.now()}.jpg`, { type: 'image/jpeg' });
    const up = await uploadMaterialImage(file, brandId.value);
    const payload = {
      name: d.name.trim(),
      category: d.category,
      backgroundUrl: d.backgroundUrl,
      bgColor: d.bgColor,
      scenePrompt: d.scenePrompt,
      allowAiBg: d.allowAiBg,
      layers: d.layers,
      previewUrl: up?.url,
      enabled: d.enabled !== false,
      sort: d.sort ?? 99,
    };
    if (d.id) await updatePosterTemplate(d.id, payload, { brandId: brandId.value });
    else await createPosterTemplate(payload, { brandId: brandId.value });
    message.success('模板已保存');
    closeEditor();
    load();
  } catch (e) {
    message.error(e?.response?.data?.msg ?? e?.message ?? '保存失败');
  } finally {
    saving.value = false;
  }
};

const toggleEnabled = async (t) => {
  try {
    await updatePosterTemplate(t.id, { enabled: !t.enabled }, { brandId: brandId.value });
    load();
  } catch (e) {
    message.error(e?.message ?? '操作失败');
  }
};

const removeTpl = async (t) => {
  try {
    await deletePosterTemplate(t.id, { brandId: brandId.value });
    message.success('已删除');
    load();
  } catch (e) {
    message.error(e?.message ?? '删除失败');
  }
};

// 上移/下移：与相邻模板交换 sort 值
const moveTpl = async (t, dir) => {
  const idx = list.value.findIndex((x) => x.id === t.id);
  const j = idx + dir;
  if (j < 0 || j >= list.value.length) return;
  const other = list.value[j];
  try {
    await Promise.all([
      updatePosterTemplate(t.id, { sort: other.sort }, { brandId: brandId.value }),
      updatePosterTemplate(other.id, { sort: t.sort }, { brandId: brandId.value }),
    ]);
    load();
  } catch (e) {
    message.error(e?.message ?? '操作失败');
  }
};

// ── 素材选择弹层 ──
const picker = ref({ open: false, mode: 'bg', layerId: null, keyword: '', page: 1, pageSize: 24, list: [], loading: false });
const pickerTitle = computed(() =>
  picker.value.mode === 'bg' ? '选择底图' : picker.value.mode === 'ref' ? '选择参考图' : '选择图片',
);
const openPicker = (mode) => {
  picker.value.mode = mode;
  picker.value.open = true;
  loadMaterials(1);
};
const loadMaterials = async (page) => {
  picker.value.page = page || 1;
  picker.value.loading = true;
  try {
    const r = await getMaterialImages({
      brandId: brandId.value,
      keyword: picker.value.keyword || undefined,
      page: picker.value.page,
      pageSize: picker.value.pageSize,
    });
    picker.value.list = r?.list ?? r ?? [];
  } catch {
    picker.value.list = [];
  } finally {
    picker.value.loading = false;
  }
};
const applyPicked = (url) => {
  const mode = picker.value.mode;
  if (mode === 'bg') {
    draft.value.backgroundUrl = url;
  } else if (mode === 'ref') {
    aiRefUrl.value = url;
    picker.value.open = false;
    return;
  } else if (mode === 'newImage') {
    const l = newImageLayer({ label: '贴纸', url });
    draft.value.layers.push(l);
    selId.value = l.id;
  } else if (mode === 'layer' && selLayer.value) {
    selLayer.value.url = url;
  }
  picker.value.open = false;
  drawEditor();
};
const uploadForPicker = async ({ file }) => {
  try {
    const r = await uploadMaterialImage(file, brandId.value);
    if (r?.url) applyPicked(r.url);
  } catch (e) {
    message.error(e?.message ?? '上传失败');
  }
};
const uploadForBg = async ({ file }) => {
  try {
    const r = await uploadMaterialImage(file, brandId.value);
    if (r?.url) {
      draft.value.backgroundUrl = r.url;
      drawEditor();
    }
  } catch (e) {
    message.error(e?.message ?? '上传失败');
  }
};
const uploadForLayer = async ({ file }) => {
  try {
    const r = await uploadMaterialImage(file, brandId.value);
    if (r?.url && selLayer.value) {
      selLayer.value.url = r.url;
      drawEditor();
    }
  } catch (e) {
    message.error(e?.message ?? '上传失败');
  }
};

// ── AI 生成底图 ──
const aiOpen = ref(false);
const aiPrompt = ref('');
const aiRefUrl = ref('');
const aiBusy = ref(false);
watch(aiOpen, (v) => {
  if (v) {
    aiPrompt.value = draft.value?.scenePrompt || '';
    aiRefUrl.value = '';
  }
});
const genAiBg = async () => {
  if (!aiPrompt.value.trim()) return message.warning('请填写底图提示词');
  if (!aiRefUrl.value) return message.warning('请选择参考图');
  aiBusy.value = true;
  try {
    const res = await generateCoverScene(
      { imageUrl: aiRefUrl.value, prompt: aiPrompt.value.trim(), width: 1080, height: 1440 },
      { brandId: brandId.value },
    );
    if (!res?.url) throw new Error(res?.msg || '生成结果为空');
    draft.value.backgroundUrl = res.url;
    message.success('底图已生成');
    aiOpen.value = false;
    drawEditor();
  } catch (e) {
    message.error(e?.response?.data?.msg ?? e?.message ?? 'AI 生成失败（算力已退回）');
  } finally {
    aiBusy.value = false;
  }
};
</script>

<style scoped>
.ptt-page {
  padding: 20px 24px;
}

.ptt-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  margin-bottom: 18px;
}

.ptt-title {
  font-size: 18px;
  font-weight: 600;
  color: #1e293b;
}

.ptt-tip {
  margin-top: 6px;
  color: #64748b;
  font-size: 12.5px;
  line-height: 1.7;
  max-width: 640px;
}

.ptt-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 16px;
}

.ptt-card {
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  overflow: hidden;
  background: #fff;
  transition: box-shadow 0.15s;
}

.ptt-card:hover {
  box-shadow: 0 8px 22px rgba(15, 23, 42, 0.1);
}

.ptt-card.off {
  opacity: 0.62;
}

.ptt-cover {
  position: relative;
  aspect-ratio: 3 / 4;
  background: #f1f5f9;
}

.ptt-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.ptt-cover-empty {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #94a3b8;
  font-size: 13px;
  padding: 12px;
  text-align: center;
}

.ptt-cat {
  position: absolute;
  top: 8px;
  left: 8px;
  background: rgba(52, 86, 230, 0.85);
  color: #fff;
  font-size: 11px;
  padding: 2px 9px;
  border-radius: 999px;
}

.ptt-state {
  position: absolute;
  top: 8px;
  right: 8px;
  background: rgba(15, 23, 42, 0.55);
  color: #cbd5e1;
  font-size: 11px;
  padding: 2px 9px;
  border-radius: 999px;
}

.ptt-state.on {
  background: rgba(22, 163, 74, 0.85);
  color: #fff;
}

.ptt-card-body {
  padding: 10px 12px 12px;
}

.ptt-card-name {
  font-weight: 600;
  color: #1e293b;
  font-size: 14px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ptt-card-sub {
  margin-top: 4px;
  color: #94a3b8;
  font-size: 11.5px;
}

.ptt-card-acts {
  margin-top: 8px;
  display: flex;
  gap: 12px;
  font-size: 12.5px;
}

.ptt-card-acts a {
  color: #3456e6;
  cursor: pointer;
}

.ptt-card-acts a.danger {
  color: #dc2626;
}

/* ── 编辑器全屏 ── */
.ptt-editor-mask {
  position: fixed;
  inset: 0;
  z-index: 1000;
  background: #f8fafc;
  display: flex;
  flex-direction: column;
}

.ptt-topbar {
  display: flex;
  align-items: center;
  gap: 16px;
  height: 52px;
  padding: 0 20px;
  background: #0b1526;
  color: #fff;
}

.ptt-topbar-name {
  flex: 1;
  display: flex;
  gap: 10px;
  justify-content: center;
}

.ptt-back {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid rgba(255, 255, 255, 0.32);
  background: rgba(255, 255, 255, 0.08);
  color: #fff;
  font-size: 13px;
  padding: 5px 14px;
  border-radius: 999px;
  cursor: pointer;
}

.ptt-back:hover {
  background: rgba(255, 255, 255, 0.18);
}

.ptt-body {
  flex: 1;
  display: flex;
  gap: 24px;
  padding: 20px 28px;
  overflow: auto;
}

.ptt-left {
  width: 430px;
  flex: 0 0 430px;
}

.ptt-right {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.ptt-canvas {
  width: min(430px, 100%);
  border-radius: 14px;
  box-shadow: 0 14px 34px rgba(15, 23, 42, 0.16);
  cursor: move;
  touch-action: none;
}

.ptt-canvas-hint {
  margin-top: 10px;
  color: #94a3b8;
  font-size: 12px;
}

.ptt-sec-title {
  font-weight: 600;
  color: #1e293b;
  font-size: 14px;
  margin: 18px 0 10px;
  padding-top: 12px;
  border-top: 1px solid #eef2f7;
}

.ptt-sec-title:first-child {
  margin-top: 0;
  padding-top: 0;
  border-top: none;
}

.ptt-bg-row {
  display: flex;
  gap: 12px;
  align-items: center;
}

.ptt-bg-thumb {
  width: 66px;
  height: 88px;
  border-radius: 8px;
  overflow: hidden;
  flex: 0 0 66px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #cbd5e1;
  font-size: 11px;
}

.ptt-bg-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.ptt-bg-btns {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.ptt-field {
  margin: 10px 0;
}

.ptt-field-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 8px 0;
  flex-wrap: wrap;
}

.ptt-field-label {
  color: #475569;
  font-size: 13px;
  flex-shrink: 0;
}

.ptt-field-hint {
  color: #94a3b8;
  font-size: 11.5px;
}

.ptt-color {
  width: 34px;
  height: 26px;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  padding: 2px;
  background: #fff;
  cursor: pointer;
}

.ptt-link {
  color: #3456e6;
  font-size: 12px;
  cursor: pointer;
}

.ptt-add-row {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}

.ptt-layers {
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: #fff;
  max-height: 220px;
  overflow: auto;
}

.ptt-layer-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  cursor: pointer;
  border-bottom: 1px solid #f1f5f9;
}

.ptt-layer-row:last-child {
  border-bottom: none;
}

.ptt-layer-row.on {
  background: #eef2ff;
}

.ptt-layer-kind {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 11.5px;
  color: #fff;
  flex-shrink: 0;
}

.ptt-layer-kind.text {
  background: #3456e6;
}

.ptt-layer-kind.image {
  background: #f59e0b;
}

.ptt-layer-label {
  flex: 1;
  color: #334155;
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ptt-layer-ops {
  display: flex;
  gap: 10px;
  font-size: 12.5px;
}

.ptt-layer-ops a {
  color: #3456e6;
  cursor: pointer;
}

.ptt-layer-ops a.danger {
  color: #dc2626;
}

.ptt-layer-empty {
  padding: 16px 12px;
  color: #94a3b8;
  font-size: 12.5px;
  text-align: center;
}

.ptt-props {
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  padding: 10px 14px 14px;
  background: #fff;
}

/* ── 素材弹层 ── */
.ptt-picker-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}

.ptt-picker-grid {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 8px;
  max-height: 380px;
  overflow: auto;
}

.ptt-picker-cell {
  aspect-ratio: 1;
  border-radius: 8px;
  overflow: hidden;
  cursor: pointer;
  border: 2px solid transparent;
  background: #f1f5f9;
}

.ptt-picker-cell:hover {
  border-color: #3456e6;
}

.ptt-picker-cell img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.ptt-picker-page {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  margin-top: 12px;
  color: #64748b;
  font-size: 12.5px;
}

.ptt-ai-ref {
  display: flex;
  align-items: center;
  gap: 12px;
}

.ptt-ai-ref img {
  width: 88px;
  height: 88px;
  object-fit: cover;
  border-radius: 8px;
  border: 1px solid #e2e8f0;
}

.ptt-ai-ref a {
  color: #3456e6;
  cursor: pointer;
  font-size: 12.5px;
}
</style>

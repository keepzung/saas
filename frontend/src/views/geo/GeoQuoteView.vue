<template>
  <PageWrapper title="报价计算器" subtitle="GEO 优化服务报价">
    <div class="geo-wrap">
      <header class="geo-banner">
        <div>
          <h1>创源无限 · GEO 报价计算器</h1>
          <p>
            标准公式：（关键词年费 × 综合难度系数 × 词级系数 ×
            数量）+ 方案规划费 + 运营分摊 + 系统算力均摊 + 媒体预算包 →
            ×(1+税率) = 含税总价
          </p>
        </div>
        <span class="geo-tag">基准 5,000 元 / 全国核心大词 / 年</span>
      </header>

      <div class="geo-grid">
        <!-- 左列 -->
        <div class="geo-col">
          <a-card :bordered="false" class="geo-card">
            <div class="sec-title">一、客户与项目</div>
            <div class="frow">
              <label>客户名称</label>
              <a-input v-model:value="state.cust" placeholder="客户公司全称" />
            </div>
            <div class="frow">
              <label>网站 / 项目</label>
              <a-input v-model:value="state.site" placeholder="域名" />
            </div>
            <div class="frow">
              <label>目标市场</label>
              <a-input v-model:value="state.market" placeholder="全国 / 省域 / 城市 / 海外" />
            </div>
            <div class="frow">
              <label>服务周期</label>
              <div>
                <a-input-number v-model:value="state.months" :min="1" class="w-full" />
                <div class="hint">个月（标准年度服务 = 12）</div>
              </div>
            </div>
          </a-card>

          <a-card :bordered="false" class="geo-card">
            <div class="sec-title">二、难度系数测算</div>
            <div class="frow">
              <label>基准单价（元/词/年）</label>
              <a-input-number v-model:value="state.base" :min="0" :step="100" class="w-full" />
            </div>
            <div class="frow">
              <label>行业 K1</label>
              <a-select v-model:value="state.k1Idx" :options="indOptions" />
            </div>
            <div class="frow">
              <label></label>
              <span class="coef">{{ k1().toFixed(2) }}</span>
            </div>
            <div class="frow">
              <label>业态 K2</label>
              <a-select v-model:value="state.k2Idx" :options="bizOptions" />
            </div>
            <div class="frow">
              <label></label>
              <span class="coef">{{ k2().toFixed(2) }}</span>
            </div>
            <div class="frow">
              <label>品牌 / 站点基础 K3</label>
              <a-select v-model:value="state.k3Idx" :options="brdOptions" />
            </div>
            <div class="frow">
              <label></label>
              <span class="coef">{{ k3().toFixed(2) }}</span>
            </div>
            <div class="kbar">
              <div>
                <small>综合难度系数 K = K1 × K2 × K3</small>
                <div class="k">{{ K.toFixed(2) }}</div>
              </div>
              <div class="kbar-right">
                <small>该系数下全国核心大词单价</small>
                <div class="k">{{ money(unitPrice) }}</div>
              </div>
            </div>
            <div v-if="kWarn" class="hint warn">{{ kWarn }}</div>
          </a-card>

          <a-card :bordered="false" class="geo-card">
            <div class="sec-title">三、关键词矩阵</div>
            <a-table
              class="kw-table"
              :columns="kwColumns"
              :data-source="rows"
              :pagination="false"
              size="small"
            >
              <template #bodyCell="{ column, record, index }">
                <template v-if="column.key === 'lv'">
                  <a-select
                    :value="record.lv"
                    :options="kwLevelOptions"
                    size="small"
                    style="width: 100%"
                    @change="(v) => (record.lv = v)"
                  />
                </template>
                <template v-else-if="column.key === 'name'">
                  <a-input v-model:value="record.name" size="small" placeholder="示例关键词" />
                </template>
                <template v-else-if="column.key === 'k4'">
                  <span class="td-num">{{ record.lv.toFixed(2) }}</span>
                </template>
                <template v-else-if="column.key === 'qty'">
                  <a-input-number
                    v-model:value="record.qty"
                    size="small"
                    :min="0"
                    :step="1"
                    :controls="false"
                    style="width: 64px"
                  />
                </template>
                <template v-else-if="column.key === 'up'">
                  <span class="td-num">{{ rowStats[index].q ? money(rowStats[index].up) : '—' }}</span>
                </template>
                <template v-else-if="column.key === 'sub'">
                  <span class="td-num">{{ rowStats[index].q ? money(rowStats[index].sub) : '—' }}</span>
                </template>
                <template v-else-if="column.key === 'op'">
                  <button class="del" type="button" @click="rows.splice(index, 1)">×</button>
                </template>
              </template>
            </a-table>
            <div class="btns">
              <a-button type="primary" @click="addRow()">+ 增加一行</a-button>
              <a-button @click="resetRows()">重置</a-button>
            </div>
            <div class="fp">{{ kwSumText }}</div>
          </a-card>

          <a-card :bordered="false" class="geo-card">
            <div class="sec-title">四、其他费用与税务</div>
            <div class="frow">
              <label>GEO 方案与规划费</label>
              <a-input-number v-model:value="state.plan" :min="0" :step="100" class="w-full" />
            </div>
            <div class="frow">
              <label>运营分摊</label>
              <a-select v-model:value="state.opsMode" :options="opsOptions" />
            </div>
            <div class="frow">
              <label>系统与算力均摊</label>
              <div>
                <a-input-number :value="sysFee" :min="0" :step="100" disabled class="w-full" />
                <div class="hint">{{ sysTierHint }}</div>
              </div>
            </div>
            <div class="frow">
              <label>官方媒体预算包</label>
              <a-input-number v-model:value="state.media" :min="0" :step="100" class="w-full" />
            </div>
            <div class="frow">
              <label>增值税率</label>
              <div>
                <a-input-number v-model:value="state.tax" :min="0" :step="0.1" class="w-full" />
                <div class="hint">%（小规模纳税人 1%）</div>
              </div>
            </div>
            <div class="frow">
              <label>优惠金额</label>
              <a-input-number v-model:value="state.disc" :min="0" :step="50" class="w-full" />
            </div>
          </a-card>
        </div>

        <!-- 右列 -->
        <div class="geo-col">
          <a-card :bordered="false" class="geo-card geo-sticky">
            <div class="sec-title">报价结果</div>
            <div class="total-block">
              <div class="lab">优惠总价（含税）</div>
              <div class="big">{{ money(fin) }}</div>
              <div class="sub">{{ finalSub }}</div>
            </div>
            <div class="lines">
              <div v-for="[name, val] in lineItems" :key="name" class="li">
                <span>{{ name }}</span>
                <span>{{ val < 0 ? '−' + money(-val) : money(val) }}</span>
              </div>
              <div class="li sum">
                <span>优惠总价（含税）</span>
                <span>{{ money(fin) }}</span>
              </div>
            </div>
            <div class="btns">
              <a-button type="primary" @click="copyQuote">复制报价明细</a-button>
              <a-button @click="printPage">打印 / 存 PDF</a-button>
            </div>
            <div class="note">
              · 主流成交区间 <b>3 万 – 10 万元</b>；高系数行业（财税/法务/金融/医疗）建议用控制词量或降级为省域/城市词回到该区间。<br />
              · 系统与算力均摊档位：1–5 词 4,500｜6–10 词 6,500｜11–20 词 9,000｜21–30 词
              12,000｜31 词以上 15,000。<br />
              · 付款方式：一次性全款、款到启动；报价有效期 15 个自然日。<br />
              · 示例口径校验：文旅/酒店行业（K=1.30）× 4 个全国核心大词 → 不含税 35,500 →
              含税 35,855 → 优惠 855 后 35,000。
            </div>
          </a-card>

          <a-card :bordered="false" class="geo-card">
            <div class="sec-title">行业 × 词量 速查（含 1% 税，全国核心大词）</div>
            <a-table
              class="quick-table"
              :columns="quickColumns"
              :data-source="quickRows"
              :pagination="false"
              size="small"
            >
              <template #bodyCell="{ column, record }">
                <template v-if="column.key === 'ind'">
                  {{ record.name }} <span class="qk">{{ record.k.toFixed(2) }}</span>
                </template>
                <template v-else-if="column.key && column.key.startsWith('q')">
                  {{ record.cells[Number(column.key.slice(1))].v.toLocaleString('zh-CN') }}
                </template>
              </template>
            </a-table>
            <div class="note">
              绿色底 = 落在 3 万–10 万主流区间。假设业态与品牌系数取 1.00、运营分摊内含、方案费
              2,000、媒体包 3,000。
            </div>
          </a-card>
        </div>
      </div>
    </div>
  </PageWrapper>
</template>

<script setup>
import { computed, h, reactive, ref } from 'vue';
import { message, Modal } from 'ant-design-vue';
import PageWrapper from '../../components/PageWrapper.vue';

// ===== 常量（与原版完全一致） =====
const IND = [
  ['财税 / 税务筹划 / 代理记账', 3.0], ['法务 / 律所 / 法律服务', 3.0],
  ['金融 / 保险 / 贷款 / 证券', 2.8], ['医疗 / 医美 / 口腔 / 眼科', 2.6],
  ['招商加盟 / 连锁招募', 2.2], ['教育 / 职教 / 留学', 2.0],
  ['软件 / SaaS / IT 服务', 1.8], ['工业制造 / 机械 / 自动化', 1.6],
  ['建材 / 家居 / 装修', 1.6], ['电商 / 消费品 / 零售', 1.4],
  ['文旅 / 酒店 / 餐饮', 1.3], ['物流 / 运输 / 仓储', 1.3],
  ['农业 / 农资 / 简易农产品加工', 1.0],
];
const BIZ = [
  ['B2B 大宗 / 定制 / 项目型', 1.2], ['B2B 标准品 / 设备', 1.1],
  ['招商加盟 / 渠道招募', 1.2], ['B2C 高客单（家装/教育/医疗）', 1.15],
  ['跨境电商 / 外贸 / 多语言', 1.15], ['B2C 标品 / 电商零售', 1.0],
  ['本地门店 / 到店服务', 0.9],
];
const BRD = [
  ['全新站 / 无历史积累', 1.2], ['有站但无 SEO/GEO 基础', 1.1],
  ['有 SEO 基础 / 部分词有排名', 1.0], ['行业头部 / 品牌词搜索量大', 0.9],
];
const KW = [
  ['全国核心大词', 1.0], ['全国行业长尾 / 疑问词', 0.7], ['省域 / 区域词', 0.8],
  ['城市 / 本地词', 0.6], ['品牌词 / 竞品词', 0.5], ['多语言 / 海外市场词', 1.3],
];
const TIERS = [[5, 4500, '1–5 词'], [10, 6500, '6–10 词'], [20, 9000, '11–20 词'], [30, 12000, '21–30 词'], [1e9, 15000, '31 词以上']];
const M = 12;

const money = (n) => '¥' + Math.round(n).toLocaleString('zh-CN');
const num = (v) => Number(v) || 0;

// ===== 表单状态 =====
const state = reactive({
  cust: '',
  site: '',
  market: '',
  months: 12,
  base: 5000,
  // K1/K2/K3 存选项索引而非系数：原版中行业/业态存在重复系数行（如 1.30 的
  // 文旅与物流），索引才能区分选中行并保持各自标签显示
  k1Idx: IND.findIndex(([, k]) => k === 1.3),
  k2Idx: BIZ.findIndex(([, k]) => k === 1.0),
  k3Idx: BRD.findIndex(([, k]) => k === 1.0),
  plan: 2000,
  opsMode: '0',
  media: 3000,
  tax: 1,
  disc: 0,
});

const k1 = () => IND[state.k1Idx][1];
const k2 = () => BIZ[state.k2Idx][1];
const k3 = () => BRD[state.k3Idx][1];

const idxOptions = (arr) => arr.map(([n, k], i) => ({ value: i, label: `${n} · ${k.toFixed(2)}` }));
const indOptions = idxOptions(IND);
const bizOptions = idxOptions(BIZ);
const brdOptions = idxOptions(BRD);
const kwLevelOptions = KW.map(([n, k]) => ({ value: k, label: n }));
const opsOptions = [
  { value: '0', label: '已含在关键词年费内（计 0）' },
  { value: '1', label: '另计：独立 PM / 内容小组' },
];

// ===== 关键词矩阵 =====
const rows = ref([]);
function addRow(lvl = 1, qty = null, name = '') {
  rows.value.push({ lv: lvl, qty, name });
}
function resetRows() {
  rows.value = [];
  addRow(1.0, 4, '');
}
resetRows();

function tier(q) {
  for (const [m, v, t] of TIERS) if (q <= m) return [v, t];
  return [15000, '31 词以上'];
}

const kwColumns = [
  { title: '关键词级别（K4）', key: 'lv', width: '22%' },
  { title: '示例关键词', key: 'name' },
  { title: '系数', key: 'k4', align: 'right', width: 66 },
  { title: '数量', key: 'qty', align: 'right', width: 80 },
  { title: '单词年费', key: 'up', align: 'right', width: 96 },
  { title: '小计', key: 'sub', align: 'right', width: 96 },
  { title: '', key: 'op', width: 40 },
];

// ===== 计算（公式与原版完全一致） =====
const K = computed(() => k1() * k2() * k3());
const unitPrice = computed(() => num(state.base) * K.value);
const months = computed(() => num(state.months) || 12);
const taxRate = computed(() => num(state.tax) / 100);

const rowStats = computed(() =>
  rows.value.map((r) => {
    const up = Math.round(num(state.base) * K.value * r.lv);
    const q = Math.max(0, parseInt(r.qty) || 0);
    return { up, q, sub: up * q };
  }),
);
const kwTotal = computed(() => rowStats.value.reduce((s, r) => s + r.sub, 0));
const qtyTotal = computed(() => rowStats.value.reduce((s, r) => s + r.q, 0));
const kwSumText = computed(
  () =>
    `关键词合计：${qtyTotal.value} 个词 · 年均单词价 ${money(
      qtyTotal.value ? kwTotal.value / qtyTotal.value : 0,
    )} · 小计 ${money(kwTotal.value)}`,
);

const sysFee = computed(() => (qtyTotal.value ? tier(qtyTotal.value)[0] : 0));
const sysTierHint = computed(() =>
  qtyTotal.value
    ? `${tier(qtyTotal.value)[1]} 档位 · ${money(sysFee.value)} / 年（自动）`
    : '请先填写关键词数量',
);
const opsFee = computed(() => (state.opsMode === '1' ? sysFee.value : 0));

const ex = computed(() => months.value / M);
const kwFeeEx = computed(() => kwTotal.value * ex.value);
const planEx = computed(() => num(state.plan) * ex.value);
const sysEx = computed(() => sysFee.value * ex.value);
const opsEx = computed(() => opsFee.value * ex.value);
const mediaEx = computed(() => num(state.media) * ex.value);
const pre = computed(
  () => kwFeeEx.value + planEx.value + sysEx.value + opsEx.value + mediaEx.value,
);
const taxAmt = computed(() => pre.value * taxRate.value);
const gross = computed(() => pre.value + taxAmt.value);
const fin = computed(() => gross.value - num(state.disc));

const finalSub = computed(
  () => `含税 ${money(gross.value)} − 优惠 ${money(num(state.disc))}　|　服务 ${months.value} 个月`,
);

const lineItems = computed(() => [
  ['关键词运营与监控', kwFeeEx.value],
  ['GEO 方案与规划', planEx.value],
  ['系统与算力均摊', sysEx.value],
  ['运营分摊（独立 PM / 内容小组）', opsEx.value],
  ['官方媒体预算包', mediaEx.value],
  ['合计（不含税）', pre.value],
  [`增值税 ${(taxRate.value * 100).toFixed(1)}%`, taxAmt.value],
  ['整体报价（含税）', gross.value],
  ['优惠金额', -num(state.disc)],
]);

const kWarn = computed(() =>
  K.value > 3.5 ? '⚠ 综合系数超过 3.50，需走特殊审批并单独说明成本构成。' : '',
);

// ===== 行业 × 词量 速查 =====
const quickColumns = [
  { title: '行业（K1）', key: 'ind', align: 'left' },
  ...[3, 5, 8, 10, 15, 20].map((c, i) => ({
    title: `${c} 词`,
    key: `q${i}`,
    align: 'right',
    customCell: (record) => ({ class: record.cells[i].in ? 'in' : '' }),
  })),
];
const quickRows = computed(() =>
  IND.map(([n, k]) => {
    const cells = [3, 5, 8, 10, 15, 20].map((c) => {
      const v = Math.round((2000 + num(state.base) * k * c + tier(c)[0] + 3000) * (1 + taxRate.value));
      return { v, in: v >= 30000 && v <= 100000 };
    });
    return { name: n, k, cells };
  }),
);

// ===== 复制 / 打印 =====
function copyQuote() {
  const L = [];
  L.push('创源无限 · GEO 优化服务报价单');
  L.push(
    `客户：${state.cust || '—'}　网站：${state.site || '—'}　市场：${state.market || '—'}　周期：${months.value} 个月`,
  );
  L.push(
    `行业系数 K1=${k1().toFixed(2)}｜业态系数 K2=${k2().toFixed(2)}｜品牌系数 K3=${k3().toFixed(2)}｜综合 K=${K.value.toFixed(2)}`,
  );
  L.push('—— 关键词矩阵 ——');
  rows.value.forEach((r, i) => {
    const st = rowStats.value[i];
    if (!st.q) return;
    const nm = (KW.find(([, k]) => k === r.lv) || ['', r.lv])[0];
    L.push(`${nm} × ${st.q}｜单价 ${money(st.up)}｜小计 ${money(st.sub)}`);
  });
  L.push('—— 费用 ——');
  L.push(`关键词运营与监控：${money(kwFeeEx.value)}`);
  L.push(`GEO 方案与规划：${money(num(state.plan))}`);
  L.push(`系统与算力均摊：${money(sysFee.value)}`);
  L.push(`运营分摊：${money(opsFee.value)}`);
  L.push(`官方媒体预算包：${money(num(state.media))}`);
  L.push(`合计（不含税）：${money(pre.value)}`);
  L.push(`增值税 ${(taxRate.value * 100).toFixed(1)}%：${money(taxAmt.value)}`);
  L.push(`整体报价（含税）：${money(gross.value)}`);
  L.push(`优惠总价（含税）：${money(fin.value)}`);
  const t = L.join('\n');
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(t).then(
      () => message.success('报价明细已复制到剪贴板'),
      () => showQuoteModal(t),
    );
  } else {
    showQuoteModal(t);
  }
}
function showQuoteModal(t) {
  Modal.info({
    title: '报价明细',
    width: 560,
    content: h('pre', { style: 'white-space:pre-wrap;font-size:12.5px;line-height:1.7;margin:0;' }, t),
  });
}
function printPage() {
  window.print();
}
</script>

<style scoped>
.geo-wrap {
  max-width: 1220px;
  margin: 0 auto;
  width: 100%;
  padding-bottom: 48px;
}

.geo-banner {
  background: linear-gradient(120deg, var(--color-primary), #6683c3);
  color: #fff;
  border-radius: 14px;
  padding: 22px 28px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.geo-banner h1 {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  letter-spacing: 0.5px;
}

.geo-banner p {
  margin: 6px 0 0;
  font-size: 12.5px;
  opacity: 0.82;
}

.geo-tag {
  background: rgba(255, 255, 255, 0.16);
  border: 1px solid rgba(255, 255, 255, 0.3);
  padding: 5px 12px;
  border-radius: 20px;
  font-size: 12px;
  white-space: nowrap;
}

.geo-grid {
  display: grid;
  grid-template-columns: 1.15fr 0.85fr;
  gap: 18px;
  margin-top: 18px;
}

@media (max-width: 940px) {
  .geo-grid {
    grid-template-columns: 1fr;
  }
}

.geo-col {
  display: flex;
  flex-direction: column;
  gap: 18px;
  min-width: 0;
}

.geo-card :deep(.ant-card-body) {
  padding: 18px 20px;
}

.geo-sticky {
  position: sticky;
  top: 12px;
}

.sec-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 14px;
  font-size: 14px;
  font-weight: 600;
  color: var(--color-text);
}

.sec-title::before {
  content: '';
  width: 4px;
  height: 14px;
  background: var(--color-primary);
  border-radius: 2px;
  flex-shrink: 0;
}

.frow {
  display: grid;
  grid-template-columns: 150px 1fr;
  gap: 10px;
  align-items: center;
  margin-bottom: 10px;
}

.frow > label {
  font-size: 13px;
  color: var(--color-text-secondary);
}

.w-full {
  width: 100%;
}

.hint {
  font-size: 11.5px;
  color: var(--color-text-tertiary);
  margin-top: 2px;
}

.hint.warn {
  color: var(--color-error);
  margin-top: 8px;
}

.coef {
  display: inline-block;
  min-width: 52px;
  text-align: center;
  font-weight: 700;
  color: var(--color-warning);
  background: #fff7e6;
  border: 1px solid #ffe1b3;
  border-radius: 6px;
  padding: 3px 8px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.kbar {
  background: #fff7e6;
  border: 1px dashed #f5c16c;
  border-radius: 10px;
  padding: 12px 16px;
  margin-top: 6px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.kbar small {
  color: var(--color-text-tertiary);
  display: block;
  font-size: 11.5px;
}

.kbar .k {
  font-size: 24px;
  font-weight: 800;
  color: var(--color-warning);
  font-variant-numeric: tabular-nums;
  margin-top: 2px;
}

.kbar-right {
  text-align: right;
}

.td-num {
  font-variant-numeric: tabular-nums;
}

.del {
  color: var(--color-error);
  border: 1px solid #fecaca;
  background: #fef2f2;
  padding: 3px 8px;
  border-radius: 6px;
  cursor: pointer;
  font-size: 12px;
  line-height: 1.4;
}

.del:hover {
  background: #fee2e2;
}

.btns {
  display: flex;
  gap: 8px;
  margin-top: 14px;
  flex-wrap: wrap;
}

.fp {
  font-size: 11.5px;
  color: var(--color-text-tertiary);
  margin-top: 8px;
  font-variant-numeric: tabular-nums;
}

.total-block {
  background: linear-gradient(135deg, var(--color-primary), #6683c3);
  color: #fff;
  border-radius: 12px;
  padding: 20px 22px;
  text-align: center;
}

.total-block .lab {
  font-size: 12.5px;
  opacity: 0.85;
  letter-spacing: 1px;
}

.total-block .big {
  font-size: 40px;
  font-weight: 800;
  margin: 6px 0;
  letter-spacing: -1px;
  font-variant-numeric: tabular-nums;
}

.total-block .sub {
  font-size: 12px;
  opacity: 0.8;
}

.lines {
  margin-top: 14px;
}

.lines .li {
  display: flex;
  justify-content: space-between;
  padding: 8px 2px;
  border-bottom: 1px dashed var(--color-border);
  font-size: 13.5px;
}

.lines .li span:last-child {
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

.lines .li.sum {
  border-bottom: none;
  border-top: 2px solid var(--color-primary);
  margin-top: 6px;
  padding-top: 11px;
  font-size: 15px;
}

.lines .li.sum span:last-child {
  color: var(--color-warning);
  font-size: 19px;
}

.note {
  font-size: 12px;
  color: var(--color-text-secondary);
  margin-top: 12px;
  line-height: 1.7;
}

.quick-table :deep(.ant-table-tbody > tr:nth-child(odd) > td) {
  background: #f8fafc;
}

.quick-table :deep(td.in),
.quick-table :deep(.ant-table-tbody > tr:nth-child(odd) > td.in) {
  background: #f6ffed;
  color: #16a34a;
  font-weight: 700;
}

.quick-table :deep(td) {
  font-variant-numeric: tabular-nums;
}

.qk {
  color: var(--color-text-tertiary);
}
</style>

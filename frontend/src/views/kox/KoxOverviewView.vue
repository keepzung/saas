<template>
  <KoxTeslaOverview v-if="isTesla" />
  <KoxDfOverviewView v-else-if="isDf" />
  <KoxMddOverview v-else-if="isMdd" />
  <PageWrapper v-else title="KOX 运营总览" subtitle="KOS/KOB/KOC 账号运营数据">
    <template #extra>
      <a-radio-group v-model:value="platform" size="small" @change="reload">
        <a-radio-button value="all">全部平台</a-radio-button>
        <a-radio-button value="xhs">小红书</a-radio-button>
      </a-radio-group>
      <a-range-picker v-model:value="range" size="small" @change="onRangeChange" />
<a-button size="small" :type="rangeDirty ? 'primary' : 'default'" style="margin-left: 8px; flex: none" @click="applyRange">搜索</a-button>
    </template>

    <a-card :bordered="false" class="hero-card">
      <div class="hero-banner">
        <div class="hero-item">
          <div class="hero-label">覆盖门店数</div>
          <div class="hero-value">{{ fmt(ov.store_num) }}</div>
        </div>
        <div class="hero-divider"></div>
        <div class="hero-item">
          <div class="hero-label">KOS 账号</div>
          <div class="hero-value primary">{{ fmt(ov.kos_num) }}</div>
        </div>
        <div class="hero-divider"></div>
        <div class="hero-item">
          <div class="hero-label">KOB 账号</div>
          <div class="hero-value violet">{{ fmt(ov.kob_num) }}</div>
        </div>
        <div class="hero-divider"></div>
        <div class="hero-item">
          <div class="hero-label">KOC 账号</div>
          <div class="hero-value green">{{ fmt(ov.koc_num) }}</div>
        </div>
        <div class="hero-divider"></div>
        <div class="hero-item">
          <div class="hero-label">内容数</div>
          <div class="hero-value">{{ fmt(ov.publish?.item_cnt) }}</div>
        </div>
        <div class="hero-divider"></div>
        <div class="hero-item">
          <div class="hero-label">阅读量</div>
          <div class="hero-value">{{ fmt(ov.publish?.view_sum) }}</div>
        </div>
      </div>
    </a-card>

    <a-row :gutter="[12, 12]" class="stat-row">
      <a-col :xs="24" :md="12" class="stat-col">
        <a-card size="small" title="内容发布 & 互动" class="fill-card">
          <div class="kv-grid">
            <div class="kv"><span>发帖账号</span><b>{{ fmt(ov.publish?.author_num) }}</b></div>
            <div class="kv"><span>内容数</span><b>{{ fmt(ov.publish?.item_cnt) }}</b></div>
            <div class="kv"><span>爆款内容</span><b>{{ fmt(ov.publish?.crazy_item_cnt) }}</b></div>
            <div class="kv"><span>人均内容</span><b>{{ ov.publish?.item_author_ratio ?? 0 }}</b></div>
            <div class="kv"><span>曝光量</span><b>{{ fmt(ov.publish?.exposure_sum) }}</b></div>
            <div class="kv"><span>阅读量</span><b>{{ fmt(ov.publish?.view_sum) }}</b></div>
            <div class="kv"><span>互动量</span><b>{{ fmt(ov.publish?.interaction_sum) }}</b></div>
            <div class="kv"><span>互动率</span><b>{{ ov.publish?.interaction_rate ?? 0 }}%</b></div>
            <div class="kv"><span>涨粉数</span><b>{{ fmt(ov.publish?.follow_count_sum) }}</b></div>
          </div>
        </a-card>
      </a-col>
      <a-col :xs="24" :md="12" class="stat-col">
        <a-card size="small" class="fill-card">
          <template #title>
            <a-tooltip :title="ov.lead_funnel?.scope_note || '线索 = 星火聚光投放私信三数 + 自然笔记私信（随区间与筛选联动）'">
              <span>线索转化</span>
            </a-tooltip>
          </template>
          <div class="kv-grid">
            <div class="kv"><span>私信咨询数</span><b>{{ fmt(ov.lead_funnel?.pm_inquiries) }}</b></div>
            <div class="kv"><span>私信开口数</span><b>{{ fmt(ov.lead_funnel?.pm_openings) }}</b></div>
            <div class="kv"><span>私信留资</span><b>{{ fmt(ov.lead_funnel?.pm_leads) }}</b></div>
            <div class="kv"><span>线索率</span><b>{{ ov.lead_funnel?.lead_rate ?? 0 }}%</b></div>
          </div>
        </a-card>
      </a-col>
    </a-row>

    <a-row :gutter="[12, 12]">
      <a-col :xs="24" :md="12">
        <a-card size="small" title="投放效率趋势">
          <div ref="adChartEl" style="height: 300px" />
        </a-card>
      </a-col>
      <a-col :xs="24" :md="12">
        <a-card size="small" title="发布 & 互动趋势">
          <div ref="pubChartEl" style="height: 300px" />
        </a-card>
      </a-col>
    </a-row>
  </PageWrapper>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { message } from 'ant-design-vue';
import dayjs from 'dayjs';
import * as echarts from 'echarts';
import PageWrapper from '../../components/PageWrapper.vue';
import KoxTeslaOverview from './components/KoxTeslaOverview.vue';
import KoxDfOverviewView from './components/KoxDfOverviewView.vue';
import KoxMddOverview from './components/KoxMddOverview.vue';
import { getKoxOverview } from '../../api/kox';
import { useAuthStore } from '../../stores/auth';

const auth = useAuthStore();
const isTesla = computed(() => Number(auth.currentBrandId) === 6);
const isDf = computed(() => [7, 8].includes(Number(auth.currentBrandId)));
const isMdd = computed(() => Number(auth.currentBrandId) === 5);

const ov = ref({});
const platform = ref('all');
const range = ref([
  dayjs().subtract(29, 'day'),
  dayjs(),
]);
// 实际参与查询的区间：仅快捷档位或「搜索」按钮会更新，改日期不再即时生效
const appliedRange = ref([...range.value]);
// 自定义区间改完不立即查询，等「搜索」按钮提交（防只改开始日期触发混合区间）
function onRangeChange() {
  /* 草稿态：不触发查询 */
}
const rangeDirty = computed(
  () =>
    !appliedRange.value?.[0] ||
    !range.value?.[0] ||
    appliedRange.value[0]?.format('YYYY-MM-DD') !== range.value[0]?.format('YYYY-MM-DD') ||
    appliedRange.value[1]?.format('YYYY-MM-DD') !== range.value[1]?.format('YYYY-MM-DD'),
);
function applyRange() {
  if (!range.value?.[0] || !range.value[1]) {
    message.warning('请选择完整的开始和结束日期');
    return;
  }
  if (range.value[0].isAfter(range.value[1])) {
    message.warning('开始日期不能晚于结束日期');
    return;
  }
  appliedRange.value = [...range.value];
  reload();
}
const adChartEl = ref(null);
const pubChartEl = ref(null);
let adChart = null;
let pubChart = null;

const fmt = (n) => (n ?? 0).toLocaleString();

async function reload() {
  try {
    const params = { platform: platform.value, brandId: auth.currentBrandId ?? undefined };
    if (appliedRange.value?.[0]) {
      params.start = appliedRange.value[0].format('YYYY-MM-DD');
      params.end = appliedRange.value[1].format('YYYY-MM-DD');
    }
    ov.value = await getKoxOverview(params);
    nextTick(renderCharts);
  } catch (e) {
    message.error(e.message || '加载总览失败');
  }
}

function renderCharts() {
  renderAdChart();
  renderPubChart();
}

function renderAdChart() {
  if (!adChartEl.value) return;
  if (!adChart) adChart = echarts.init(adChartEl.value);
  const trend = ov.value.trend ?? [];
  const dates = trend.map((t) => t.date.slice(5));
  const ctr = trend.map((t) =>
    t.ad_impression ? Math.round((t.ad_click / t.ad_impression) * 10000) / 100 : 0,
  );
  adChart.setOption(
    {
      tooltip: { trigger: 'axis' },
      legend: { data: ['投放消耗', '曝光量', '点击量', 'CTR', '私信留资'], textStyle: { fontSize: 11 } },
      grid: { left: 56, right: 60, top: 40, bottom: 28 },
      xAxis: { type: 'category', data: dates },
      yAxis: [
        { type: 'value', name: '消耗(元)/留资' },
        {
          type: 'value',
          name: '曝光/点击',
          axisLabel: { formatter: (v) => (v >= 1000 ? `${Math.round(v / 1000)}k` : v) },
        },
      ],
      series: [
        { name: '投放消耗', type: 'line', smooth: true, data: trend.map((t) => t.ad_cost ?? 0), itemStyle: { color: '#3456E6' }, areaStyle: { color: 'rgba(52,86,230,0.08)' } },
        { name: '私信留资', type: 'line', smooth: true, data: trend.map((t) => t.ad_msg_leads ?? 0), itemStyle: { color: '#7c3aed' } },
        { name: '曝光量', type: 'line', smooth: true, yAxisIndex: 1, data: trend.map((t) => t.ad_impression ?? 0), itemStyle: { color: '#16a34a' } },
        { name: '点击量', type: 'line', smooth: true, yAxisIndex: 1, data: trend.map((t) => t.ad_click ?? 0), itemStyle: { color: '#d97706' } },
        { name: 'CTR', type: 'line', smooth: true, yAxisIndex: 1, data: ctr, itemStyle: { color: '#fb7185' }, tooltip: { valueFormatter: (v) => `${v}%` } },
      ],
    },
    { notMerge: true },
  );
}

function renderPubChart() {
  if (!pubChartEl.value) return;
  if (!pubChart) pubChart = echarts.init(pubChartEl.value);
  const trend = ov.value.trend ?? [];
  const dates = trend.map((t) => t.date.slice(5));
  pubChart.setOption(
    {
      tooltip: { trigger: 'axis' },
      legend: { data: ['内容数', '阅读量', '互动量', '私信留资'], textStyle: { fontSize: 11 } },
      grid: { left: 56, right: 56, top: 40, bottom: 28 },
      xAxis: { type: 'category', data: dates },
      yAxis: [
        { type: 'value', name: '内容/留资' },
        { type: 'value', name: '阅读/互动', axisLabel: { formatter: (v) => `${Math.round(v / 1000)}k` } },
      ],
      series: [
        { name: '内容数', type: 'line', smooth: true, data: trend.map((t) => t.item_cnt), itemStyle: { color: '#3456E6' }, areaStyle: { color: 'rgba(52,86,230,0.08)' } },
        { name: '阅读量', type: 'line', smooth: true, yAxisIndex: 1, data: trend.map((t) => t.view_sum), itemStyle: { color: '#16a34a' } },
        { name: '互动量', type: 'line', smooth: true, yAxisIndex: 1, data: trend.map((t) => t.interaction_sum), itemStyle: { color: '#d97706' } },
        { name: '私信留资', type: 'line', smooth: true, data: trend.map((t) => t.total_pm_leads), itemStyle: { color: '#7c3aed' } },
      ],
    },
    { notMerge: true },
  );
}

function onResize() {
  adChart?.resize();
  pubChart?.resize();
}

onMounted(() => {
  reload();
  window.addEventListener('resize', onResize);
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize);
  adChart?.dispose();
  pubChart?.dispose();
});
</script>

<style scoped>
.hero-banner {
  display: flex;
  align-items: center;
  gap: 28px;
  padding: 4px 8px;
  flex-wrap: wrap;
}

.hero-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.hero-label {
  font-size: 12px;
  color: var(--color-text-secondary);
}

.hero-value {
  font-size: 28px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  line-height: 1.15;
  color: #1e293b;
  font-family: 'DIN Alternate', 'Bahnschrift', -apple-system, sans-serif;
}

.hero-value.primary {
  color: #2563eb;
}

.hero-value.violet {
  color: #7c3aed;
}

.hero-value.green {
  color: #16a34a;
}

.hero-divider {
  width: 1px;
  height: 36px;
  background: #e2e8f0;
  flex-shrink: 0;
}

.kv-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px 24px;
}

.kv {
  display: flex;
  justify-content: space-between;
  font-size: 13px;
  padding: 4px 0;
  border-bottom: 1px dashed var(--color-border-secondary);
}

.kv span {
  color: var(--color-text-secondary);
}

/* 同行指标卡等高、下端拉齐 */
.stat-col {
  display: flex;
}
.stat-col .fill-card {
  flex: 1;
  width: 100%;
}
.stat-col .fill-card :deep(.ant-card-body) {
  height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
}

@media (max-width: 767px) {
  .hero-banner {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 12px 8px;
    padding: 0;
  }

  .hero-divider {
    display: none;
  }

  .hero-value {
    font-size: 20px;
  }
}
</style>

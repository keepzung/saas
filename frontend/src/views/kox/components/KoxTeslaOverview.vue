<template>
  <PageWrapper title="运营总览" subtitle="特斯拉 KOS 运营数据">
    <div class="tesla-ov">
      <a-card size="small" class="filter-card">
        <div class="filter-row">
          <a-radio-group v-model:value="quick" size="small" @change="onQuickChange">
            <a-radio-button value="7">近7天</a-radio-button>
            <a-radio-button value="30">近30天</a-radio-button>
          </a-radio-group>
          <a-range-picker v-model:value="range" size="small" @change="onRangeChange" />
          <a-button
            size="small"
            :type="rangeDirty ? 'primary' : 'default'"
            class="range-apply"
            @click="applyRange"
            >搜索</a-button
          >
          <span class="f-label">账号标签：</span>
          <a-select
            v-model:value="accountTag"
            size="small"
            mode="multiple"
            :max-tag-count="1"
            style="width: 200px"
            allow-clear
            placeholder="全部"
            :options="tagOptions"
            @change="reload"
          />
          <span class="f-label">大区：</span>
          <a-radio-group v-model:value="regionName" size="small" @change="reload">
            <a-radio-button value="">全部</a-radio-button>
            <a-radio-button v-for="r in regionOptions" :key="r" :value="r">{{ r }}</a-radio-button>
          </a-radio-group>
        </div>
      </a-card>

      <a-row :gutter="12" class="top-row" align="stretch">
        <a-col :span="12">
          <a-card size="small" :bordered="false" class="ov-card">
            <template #title>
              <div class="sec-head"><span class="bar"></span>账号总览</div>
            </template>
            <div class="ov3">
              <div class="ov3-item"><span>KOS账号数</span><b class="c-primary">{{ fmt(ov.global?.kos_num) }}</b></div>
              <div class="ov3-item"><span>门店中心数</span><b>{{ fmt(ov.global?.store_num) }}</b></div>
            </div>
            <div ref="regionBarEl" class="chart-fill" />
          </a-card>
        </a-col>
        <a-col :span="12">
          <a-card size="small" :bordered="false" class="ov-card">
            <template #title>
              <div class="sec-head"><span class="bar"></span>内容运营表现</div>
            </template>
            <div class="ov6">
              <div class="ov6-item" :class="{ active: ovMetric === 'item' }" @click="ovMetric = 'item'"><span>内容发布数</span><b>{{ fmt(ov.summary?.item_cnt) }}</b></div>
              <div class="ov6-item" :class="{ active: ovMetric === 'exposure' }" @click="ovMetric = 'exposure'"><span>内容曝光数</span><b>{{ fmt(ov.summary?.exposure_sum) }}</b></div>
              <div class="ov6-item" :class="{ active: ovMetric === 'view' }" @click="ovMetric = 'view'"><span>内容总阅读量</span><b>{{ fmt(ov.summary?.view_sum) }}</b></div>
              <div class="ov6-item" :class="{ active: ovMetric === 'interaction' }" @click="ovMetric = 'interaction'"><span>内容总互动量</span><b>{{ fmt(ov.summary?.interaction_sum) }}</b></div>
              <div class="ov6-item"><span>平均发布数</span><b>{{ ov.summary?.avg_publish ?? 0 }}</b></div>
              <div class="ov6-item" :class="{ active: ovMetric === 'leads' }" @click="ovMetric = 'leads'"><span>线索数据之和</span><b class="c-green">{{ fmt(ov.lead_funnel?.total_leads ?? ov.lead_funnel?.pm_leads) }}</b></div>
            </div>
            <div ref="regionLineEl" class="chart-fill" />
          </a-card>
        </a-col>
      </a-row>

      <a-card size="small" :bordered="false" class="strip-card">
        <div class="strip">
          <div class="strip-item"><span>KOS账号数</span><b>{{ fmt(ov.summary?.kos_num) }}</b></div>
          <div class="strip-item"><span>门店中心数</span><b>{{ fmt(ov.summary?.store_num) }}</b></div>
          <div class="strip-item"><span>内容发布数</span><b class="c-primary">{{ fmt(ov.summary?.item_cnt) }}</b></div>
          <div class="strip-item"><span>内容曝光数</span><b>{{ fmt(ov.summary?.exposure_sum) }}</b></div>
          <div class="strip-item"><span>内容总阅读量</span><b>{{ fmt(ov.summary?.view_sum) }}</b></div>
          <div class="strip-item"><span>内容总互动量</span><b>{{ fmt(ov.summary?.interaction_sum) }}</b></div>
          <div class="strip-item"><span>平均发布数</span><b>{{ ov.summary?.avg_publish ?? 0 }}</b></div>
        </div>
      </a-card>

      <a-card :bordered="false" class="hero-card">
        <div class="sec-title">
          <span class="bar"></span>运营大盘数据与核心漏斗
          <a-tooltip title="账号与内容指标随标签/大区筛选联动；线索为投放+自然口径">
            <question-circle-outlined class="q-icon" />
          </a-tooltip>
        </div>
        <div class="hero-banner">
          <div class="hero-item">
            <div class="hero-label">运营账号数</div>
            <div class="hero-value">{{ fmt(ov.summary?.kos_num) }}</div>
            <div class="hero-sub">门店/中心: {{ fmt(ov.summary?.store_num) }}</div>
          </div>
          <div class="hero-divider"></div>
          <div class="hero-item">
            <div class="hero-label">产出内容数</div>
            <div class="hero-value">{{ fmt(ov.summary?.item_cnt) }}</div>
            <div class="hero-sub">账均发布: {{ ov.summary?.avg_publish ?? 0 }}</div>
          </div>
          <div class="hero-divider"></div>
          <div class="hero-item">
            <div class="hero-label">总阅读/播放量</div>
            <div class="hero-value primary">{{ fmt(ov.summary?.view_sum) }}</div>
            <div class="hero-sub">总互动量: {{ fmt(ov.summary?.interaction_sum) }}</div>
          </div>
          <div class="hero-divider"></div>
          <div class="hero-item">
            <div class="hero-label">全部线索/留资数</div>
            <div class="hero-value green">{{ fmt(ov.lead_funnel?.total_leads ?? ov.lead_funnel?.pm_leads) }}</div>
          </div>
        </div>
      </a-card>

      <a-card size="small">
        <a-tabs v-model:activeKey="blockTab" size="small">
          <a-tab-pane key="publish" tab="内容发布 & 互动">
            <div class="metric-grid">
              <div class="kv"><span>KOS 账号数</span><b class="c-primary">{{ fmt(ov.summary?.kos_num) }}</b></div>
              <div class="kv"><span>内容发布数</span><b>{{ fmt(ov.summary?.item_cnt) }}</b></div>
              <div class="kv"><span>账均发布</span><b>{{ ov.summary?.avg_publish ?? 0 }}</b></div>
              <div class="kv"><span>新增粉丝数</span><b>{{ fmt(ov.publish?.follow_count_sum) }}</b></div>
              <div class="kv"><span>总曝光量</span><b>{{ fmt(ov.summary?.exposure_sum) }}</b></div>
              <div class="kv"><span>总阅读量</span><b>{{ fmt(ov.summary?.view_sum) }}</b></div>
              <div class="kv">
                <span>
                  点击率（阅读/曝光）
                  <a-tooltip title="总阅读量 / 总曝光量">
                    <question-circle-outlined class="q-icon" />
                  </a-tooltip>
                </span>
                <b class="c-violet">{{ ctrPct }}%</b>
              </div>
              <div class="kv"><span>总互动量</span><b>{{ fmt(ov.summary?.interaction_sum) }}</b></div>
              <div class="kv"><span>互动率</span><b>{{ ov.summary?.interaction_rate ?? 0 }}%</b></div>
            </div>
          </a-tab-pane>
          <a-tab-pane key="lead" tab="线索转化">
            <div class="metric-grid">
              <div class="kv"><span>私信进线</span><b>{{ fmt(ov.lead_funnel?.pm_inquiries) }}</b></div>
              <div class="kv">
                <span>
                  私信开口
                  <a-tooltip :title="ov.lead_funnel?.scope_note || '开口含投放+自然口径'">
                    <question-circle-outlined class="q-icon" />
                  </a-tooltip>
                </span>
                <b class="c-primary">{{ fmt(ov.lead_funnel?.pm_openings) }}</b>
              </div>
              <div class="kv"><span>私信留资</span><b>{{ fmt(ov.lead_funnel?.pm_leads) }}</b></div>
              <div class="kv"><span>开口率（开口/进线）</span><b class="c-violet">{{ ov.lead_funnel?.open_rate ?? 0 }}%</b></div>
              <div class="kv"><span>留资率（留资/进线）</span><b class="c-green">{{ ov.lead_funnel?.lead_rate ?? 0 }}%</b></div>
              <template v-if="ov.lead_funnel?.total_leads != null">
                <div class="kv"><span>总留资（未去重）</span><b class="c-green">{{ fmt(ov.lead_funnel?.total_leads) }}</b></div>
              </template>
            </div>
          </a-tab-pane>
        </a-tabs>
      </a-card>

      <a-row :gutter="12">
        <a-col :span="12">
          <a-card size="small" title="运营趋势">
            <div ref="opsChartEl" style="height: 300px" />
          </a-card>
        </a-col>
        <a-col :span="12">
          <a-card size="small" title="投放趋势">
            <div ref="adChartEl" style="height: 300px" />
          </a-card>
        </a-col>
      </a-row>

      <a-row :gutter="12" align="stretch" class="bottom-row">
        <a-col :span="14">
          <a-card size="small" class="fill-card">
            <div class="rank-head">
              <div class="rank-tabs">
                <span class="bar"></span><b>账号排行</b>
                <a-radio-group v-model:value="rankMetric" size="small" @change="loadRank">
                  <a-radio-button v-for="m in RANK_METRICS" :key="m.key" :value="m.key">{{ m.label }}</a-radio-button>
                </a-radio-group>
              </div>
              <div class="rank-filters">
                <a-select
                  v-model:value="rankTag"
                  size="small"
                  style="width: 110px"
                  allow-clear
                  placeholder="账号标签"
                  :options="tagOptions"
                  @change="loadRank"
                />
                <a-select
                  v-model:value="rankRegion"
                  size="small"
                  style="width: 110px"
                  allow-clear
                  placeholder="区域"
                  :options="regionOptions.map((r) => ({ label: r, value: r }))"
                  @change="loadRank"
                />
                <a class="rank-more" @click="goAccount">查看全部</a>
              </div>
            </div>
            <div class="rank-list">
              <div v-for="(r, i) in rankList" :key="r.account_id" class="rank-row" @click="goAccount(r)">
                <span class="rank-no">
                  <template v-if="i < 3">
                    <span :class="['crown', `crown-${i + 1}`]">{{ CROWNS[i] }}</span>
                  </template>
                  <template v-else>{{ i + 1 }}</template>
                </span>
                <span class="rank-name" :title="r.nickname">{{ r.nickname }}</span>
                <span class="rank-value">{{ fmt(rankValue(r)) }}</span>
              </div>
              <a-empty v-if="!rankList.length" :image="Empty.PRESENTED_IMAGE_SIMPLE" />
            </div>
          </a-card>
        </a-col>
        <a-col :span="10">
          <a-card size="small" class="fill-card">
            <div class="rank-head">
              <div class="rank-tabs">
                <span class="bar"></span><b>热门内容</b>
                <a class="rank-more" @click="goHot">更多</a>
              </div>
            </div>
            <div class="hot-list">
              <div v-for="n in hotList" :key="n.id" class="hot-row" @click="openNote(n)">
                <div class="hot-thumb">
                  <img
                    v-if="n.cover_url"
                    :src="n.cover_url"
                    loading="lazy"
                    referrerpolicy="no-referrer"
                    @error="onCoverErr(n)"
                  />
                  <img
                    v-else
                    :src="`/images/kox-notes/note${(n.id % 5) + 1}.webp`"
                    loading="lazy"
                  />
                </div>
                <div class="hot-main">
                  <div class="hot-title" :title="n.title">{{ n.title }}</div>
                  <div class="hot-meta">@{{ n.author_name }} · {{ fmtTime(n.publish_time) }} · 来自:小红书</div>
                </div>
                <div class="hot-heat">🔥 {{ fmt(n.views) }}</div>
              </div>
              <a-empty v-if="!hotList.length" :image="Empty.PRESENTED_IMAGE_SIMPLE" />
            </div>
          </a-card>
        </a-col>
      </a-row>
    </div>
  </PageWrapper>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { message } from 'ant-design-vue';
import { Empty } from 'ant-design-vue';
import dayjs from 'dayjs';
import * as echarts from 'echarts';
import { useRouter } from 'vue-router';
import { QuestionCircleOutlined } from '@ant-design/icons-vue';
import PageWrapper from '../../../components/PageWrapper.vue';
import {
  getKoxAccountRanking,
  getKoxAccounts,
  getKoxNotes,
  getKoxOverview,
} from '../../../api/kox';
import { useAuthStore } from '../../../stores/auth';

const auth = useAuthStore();
const router = useRouter();

const CROWNS = ['👑', '🥈', '🥉'];
const RANK_METRICS = [
  { key: 'pm_leads', label: '留资数', field: 'pm_leads' },
  { key: 'exposure_sum', label: '曝光数', field: 'exposure_sum' },
  { key: 'view_sum', label: '阅读数', field: 'view_sum' },
  { key: 'interaction_sum', label: '互动数', field: 'interaction_sum' },
  // CES=聚光「商业内容管理」按笔记累计口径（赞1+藏1+评4+享4+关注8）
  { key: 'ces', label: 'CES', field: 'ces' },
  { key: 'item_cnt', label: '内容发布数', field: 'item_cnt' },
];

const quick = ref('30');
const range = ref([dayjs().subtract(29, 'day'), dayjs()]);
// 实际参与查询的区间：仅快捷档位或「搜索」按钮会更新，改日期不再即时生效
const appliedRange = ref([dayjs().subtract(29, 'day'), dayjs()]);
const accountTag = ref([]);
const regionName = ref('');
const tagOptions = ref([]);
const regionOptions = ref([]);
const blockTab = ref('publish');
const rankMetric = ref('pm_leads');
const ovMetric = ref('item');

const ov = ref({});
const rankList = ref([]);
const hotList = ref([]);
// 点击率 = 员工数据 点击/曝光（summary.ctr，E 口径）；无 E 数据时回退 阅读/曝光
const ctrPct = computed(() => {
  const s = ov.value?.summary ?? {};
  if (s.ctr != null) return Number(s.ctr);
  const exp = Number(s.exposure_sum ?? 0);
  const view = Number(s.view_sum ?? 0);
  if (!exp) return 0;
  return Math.round((view / exp) * 10000) / 100;
});
// 账号排行迷你榜筛选
const rankTag = ref(undefined);
const rankRegion = ref('');

let opsChart = null;
let adChart = null;
let regionBarChart = null;
let regionLineChart = null;
const opsChartEl = ref(null);
const adChartEl = ref(null);
const regionBarEl = ref(null);
const regionLineEl = ref(null);

const fmt = (n) => (n ?? 0).toLocaleString();
const fmtTime = (t) => (t ? dayjs(t).format('YYYY-MM-DD HH:mm') : '-');
const rankField = computed(
  () => RANK_METRICS.find((m) => m.key === rankMetric.value)?.field ?? 'pm_leads',
);
const rankValue = (r) => r[rankField.value];

function dateParams() {
  const p = { brandId: auth.currentBrandId ?? undefined };
  if (appliedRange.value?.[0]) {
    p.start = appliedRange.value[0].format('YYYY-MM-DD');
    p.end = appliedRange.value[1].format('YYYY-MM-DD');
  }
  // 账号标签多选：逗号分隔传后端（overview/noteFilters/account-ranking 均按 in 列表解析）
  if (accountTag.value?.length) p.accountTag = accountTag.value.join(',');
  if (regionName.value) p.regionName = regionName.value;
  return p;
}

async function loadFacets() {
  try {
    const res = await getKoxAccounts({ brandId: auth.currentBrandId, page_size: 1 });
    regionOptions.value = res.region_facets ?? [];
    tagOptions.value = (res.tag_facets ?? []).map((t) => ({ label: t, value: t }));
  } catch {
    /* 筛选项加载失败不阻塞主数据 */
  }
}

async function reload() {
  try {
    ov.value = await getKoxOverview(dateParams());
    await Promise.all([loadRank(), loadHot()]);
    await nextTick();
    renderOpsChart();
    renderAdChart();
    renderRegionBar();
    renderRegionLine();
  } catch (e) {
    message.error(e.message || '加载总览失败');
  }
}

async function loadRank() {
  try {
    const params = { ...dateParams(), metric: rankMetric.value, page_size: 20 };
    // 排行卡自带筛选优先；未选时跟随页面级筛选（多标签逗号拼接，后端 in 解析）
    const tag = rankTag.value ?? (accountTag.value?.length ? accountTag.value.join(',') : '');
    const region = rankRegion.value ?? regionName.value;
    if (tag) params.tag = tag;
    if (region) params.regionName = region;
    const res = await getKoxAccountRanking(params);
    rankList.value = res.list ?? [];
  } catch {
    rankList.value = [];
  }
}

async function loadHot() {
  try {
    // 客户批注「不要留空填满」：拉满 20 条，列表内部滚动补齐与左栏等高
    const res = await getKoxNotes({ ...dateParams(), metric: 'views', page_size: 20 });
    hotList.value = (res.list ?? []).slice(0, 20);
  } catch {
    hotList.value = [];
  }
}

function onQuickChange() {
  const days = Number(quick.value);
  range.value = [dayjs().subtract(days - 1, 'day'), dayjs()];
  appliedRange.value = [...range.value];
  reload();
}

// 自定义区间改完不立即查询（客户只改开始日期就触发了混合区间，如 10-01~今天）；
// 等「搜索」按钮 applyRange 提交，草稿与已应用不一致时按钮高亮提示。
function onRangeChange() {
  quick.value = undefined;
}

const rangeDirty = computed(
  () =>
    !appliedRange.value?.[0] ||
    !range.value?.[0] ||
    appliedRange.value[0].format('YYYY-MM-DD') !== range.value[0].format('YYYY-MM-DD') ||
    appliedRange.value[1]?.format('YYYY-MM-DD') !== range.value[1]?.format('YYYY-MM-DD'),
);

function applyRange() {
  if (!range.value?.[0] || !range.value?.[1]) {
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

function renderOpsChart() {
  if (!opsChartEl.value) return;
  if (!opsChart) opsChart = echarts.init(opsChartEl.value);
  const trend = ov.value.trend ?? [];
  opsChart.setOption(
    {
      tooltip: { trigger: 'axis' },
      legend: { data: ['内容数', '曝光数', '互动数'], top: 0 },
      grid: { left: 56, right: 56, top: 36, bottom: 28 },
      xAxis: { type: 'category', data: trend.map((t) => t.date.slice(5)) },
      yAxis: [
        { type: 'value', name: '内容数' },
        { type: 'value', name: '曝光/互动', axisLabel: { formatter: (v) => (v >= 10000 ? `${Math.round(v / 10000)}w` : v >= 1000 ? `${Math.round(v / 1000)}k` : v) } },
      ],
      series: [
        { name: '内容数', type: 'line', smooth: true, data: trend.map((t) => t.item_cnt ?? 0), itemStyle: { color: '#3456E6' }, areaStyle: { color: 'rgba(52,86,230,0.08)' } },
        { name: '曝光数', type: 'line', smooth: true, yAxisIndex: 1, data: trend.map((t) => t.exposure_sum ?? 0), itemStyle: { color: '#16a34a' } },
        { name: '互动数', type: 'line', smooth: true, yAxisIndex: 1, data: trend.map((t) => t.interaction_sum ?? 0), itemStyle: { color: '#d97706' } },
      ],
    },
    { notMerge: true },
  );
}

function renderAdChart() {
  if (!adChartEl.value) return;
  if (!adChart) adChart = echarts.init(adChartEl.value);
  const trend = ov.value.trend ?? [];
  adChart.setOption(
    {
      tooltip: { trigger: 'axis' },
      legend: { data: ['进线数', '开口数', '留资数'], top: 0 },
      grid: { left: 44, right: 20, top: 36, bottom: 28 },
      xAxis: { type: 'category', data: trend.map((t) => t.date.slice(5)) },
      yAxis: { type: 'value' },
      series: [
        { name: '进线数', type: 'line', smooth: true, data: trend.map((t) => t.ad_msg_enter ?? 0), itemStyle: { color: '#3456E6' } },
        { name: '开口数', type: 'line', smooth: true, data: trend.map((t) => t.ad_msg_open ?? 0), itemStyle: { color: '#f97316' } },
        { name: '留资数', type: 'line', smooth: true, data: trend.map((t) => t.ad_msg_leads ?? 0), itemStyle: { color: '#16a34a' } },
      ],
    },
    { notMerge: true },
  );
}

function renderRegionBar() {
  if (!regionBarEl.value) return;
  if (!regionBarChart) regionBarChart = echarts.init(regionBarEl.value);
  const rows = ov.value.global?.region_kos ?? [];
  regionBarChart.setOption(
    {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { left: 40, right: 16, top: 20, bottom: 40 },
      xAxis: { type: 'category', data: rows.map((r) => r.region), axisLabel: { rotate: 40, fontSize: 11, interval: 0 } },
      yAxis: { type: 'value' },
      series: [
        { name: 'KOS', type: 'bar', barMaxWidth: 26, itemStyle: { color: '#5b7cf0', borderRadius: [4, 4, 0, 0] }, data: rows.map((r) => r.kos_cnt) },
      ],
    },
    { notMerge: true },
  );
}

function renderRegionLine() {
  if (!regionLineEl.value) return;
  if (!regionLineChart) regionLineChart = echarts.init(regionLineEl.value);
  const metrics = {
    item: { key: 'item_cnt', label: '内容发布数' },
    exposure: { key: 'exposure_sum', label: '内容曝光数' },
    view: { key: 'view_sum', label: '内容总阅读量' },
    interaction: { key: 'interaction_sum', label: '内容总互动量' },
    leads: { key: 'pm_leads', label: '线索数据之和' },
  };
  const cfg = metrics[ovMetric.value] ?? metrics.item;
  const rows = ov.value.global?.region_content ?? [];
  regionLineChart.setOption(
    {
      tooltip: { trigger: 'axis' },
      grid: { left: 52, right: 20, top: 20, bottom: 40 },
      xAxis: { type: 'category', data: rows.map((r) => r.region), axisLabel: { rotate: 40, fontSize: 11, interval: 0 } },
      yAxis: { type: 'value' },
      series: [
        {
          name: cfg.label,
          type: 'line',
          smooth: true,
          symbol: 'circle',
          symbolSize: 6,
          itemStyle: { color: '#3456E6' },
          areaStyle: { color: 'rgba(52,86,230,0.10)' },
          label: { show: true, position: 'top', fontSize: 10, color: '#64748b' },
          data: rows.map((r) => r[cfg.key] ?? 0),
        },
      ],
    },
    { notMerge: true },
  );
}

watch(ovMetric, () => {
  nextTick(renderRegionLine);
});

function openNote(n) {
  if (n.note_url) window.open(n.note_url, '_blank');
  else message.info('该笔记无链接');
}

// 封面加载失败先重试一次（xhs CDN 偶发超时），仍失败再落占位
function onCoverErr(n) {
  if (!n._coverRetried) {
    n._coverRetried = true;
    n.cover_url = `${n.cover_url}${n.cover_url.includes('?') ? '&' : '?'}t=${Date.now()}`;
  } else {
    n.cover_url = null;
  }
}

function goAccount() {
  const q = new URLSearchParams();
  q.set('start', range.value?.[0]?.format('YYYY-MM-DD') ?? '');
  q.set('end', range.value?.[1]?.format('YYYY-MM-DD') ?? '');
  const tag = rankTag.value ?? (accountTag.value?.length ? accountTag.value.join(',') : '');
  const region = rankRegion.value ?? regionName.value;
  if (tag) q.set('tag', tag);
  if (region) q.set('regionName', region);
  router.push(`/kox_df/operation-analysis/author-ranking?${q.toString()}`);
}

function goHot() {
  router.push('/kox_df/operation-analysis/hot-content');
}

function onResize() {
  opsChart?.resize();
  adChart?.resize();
  regionBarChart?.resize();
  regionLineChart?.resize();
}

// 容器尺寸变化（父级卡片等高拉伸/侧栏收起）时重绘图表，消除柱状图下方留白
let chartObserver = null;
function observeCharts() {
  if (chartObserver || typeof ResizeObserver === 'undefined') return;
  chartObserver = new ResizeObserver(() => onResize());
  for (const el of [opsChartEl.value, adChartEl.value, regionBarEl.value, regionLineEl.value]) {
    if (el) chartObserver.observe(el);
  }
}

onMounted(() => {
  loadFacets();
  reload();
  window.addEventListener('resize', onResize);
  observeCharts();
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize);
  chartObserver?.disconnect();
  chartObserver = null;
  opsChart?.dispose();
  adChart?.dispose();
  regionBarChart?.dispose();
  regionLineChart?.dispose();
});
</script>

<style scoped>
.sec-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.sec-head .bar,
.sec-title .bar,
.rank-head .bar {
  width: 4px;
  height: 14px;
  border-radius: 2px;
  background: #3456e6;
  display: inline-block;
}

.sec-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 600;
  margin-bottom: 14px;
}

.q-icon {
  color: #94a3b8;
  font-size: 13px;
}

/* 顶部两卡等高等宽：卡片纵向 flex，图表区弹性填充；两卡指标区固定等高（96px），
   保证左右图表画布同高、下沿严格对齐（不依赖行拉伸行为） */
.top-row {
  align-items: stretch;
}
.top-row > .ant-col {
  display: flex;
}
.top-row .ov-card {
  flex: 1;
  display: flex;
  flex-direction: column;
}
.top-row .ov-card .ant-card-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.top-row .chart-fill {
  flex: 1;
  min-height: 220px;
}

.ov3 {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  margin-bottom: 8px;
  min-height: 96px;
  align-content: stretch;
}

.ov3-item,
.ov6-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  background: #f8fafc;
  border-radius: 8px;
  padding: 8px 10px;
  border: 1px solid transparent;
}

.ov3-item span,
.ov6-item span {
  font-size: 12px;
  color: var(--color-text-secondary);
  white-space: nowrap;
}

.ov3-item b,
.ov6-item b {
  font-size: 18px;
  font-variant-numeric: tabular-nums;
}

.ov6 {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  margin-bottom: 8px;
  min-height: 96px;
  align-content: stretch;
}

.ov6-item {
  cursor: pointer;
}

.ov6-item.active {
  border-color: #3456e6;
  background: #eef2ff;
}

.ov6-item.active span {
  color: #3456e6;
}

.filter-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.f-label {
  color: var(--color-text-secondary);
  font-size: 13px;
}

.range-apply {
  flex: none;
}

.strip-card {
  margin-bottom: 12px;
}

.strip {
  display: grid;
  grid-template-columns: repeat(8, 1fr);
  gap: 8px;
}

.strip-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  background: #f8fafc;
  border-radius: 8px;
  padding: 8px 10px;
  min-width: 0;
}

.strip-item span {
  font-size: 12px;
  color: var(--color-text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.strip-item b {
  font-size: 16px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.hero-card {
  margin-bottom: 12px;
}

.hero-banner {
  display: flex;
  align-items: stretch;
  padding: 8px 0;
}

.hero-item {
  flex: 1 1 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 2px;
  min-width: 0;
  padding: 4px 12px;
}

.hero-label {
  font-size: 13px;
  color: var(--color-text-secondary);
}

.hero-value {
  font-size: 30px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  line-height: 1.15;
  color: #1e293b;
  font-family: 'DIN Alternate', 'Bahnschrift', -apple-system, sans-serif;
}

.hero-value.primary {
  color: #2563eb;
}

.hero-value.green {
  color: #16a34a;
}

.hero-sub {
  font-size: 12px;
  color: #94a3b8;
}

.hero-divider {
  width: 1px;
  height: 44px;
  background: #e2e8f0;
  align-self: center;
  flex-shrink: 0;
}

.metric-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px 28px;
}

.kv {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 13px;
  padding: 8px 10px;
  background: #f8fafc;
  border-radius: 8px;
}

.kv span {
  color: var(--color-text-secondary);
}

.kv b {
  font-variant-numeric: tabular-nums;
}

.c-primary {
  color: #2563eb;
}

.c-violet {
  color: #7c3aed;
}

.c-green {
  color: #16a34a;
}

.funnel-break {
  margin-top: 12px;
  padding: 8px 12px;
  background: #f8fafc;
  border-radius: 8px;
  color: var(--color-text-secondary);
  font-size: 12px;
}

.rank-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
  min-height: 24px;
}

.rank-tabs {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.rank-more {
  font-size: 12px;
}

.rank-filters {
  display: flex;
  align-items: center;
  gap: 8px;
}

.rank-list {
  display: flex;
  flex-direction: column;
  /* 客户批注「不要留空填满」：双列表等高，超出内部滚动 */
  max-height: 640px;
  overflow-y: auto;
}

.rank-row {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 40px;
  padding: 0 8px;
  border-radius: 8px;
  cursor: pointer;
  font-size: 13px;
}

.rank-row:nth-child(odd) {
  background: #f8fafc;
}

.rank-row:hover {
  background: #eef2ff;
}

.rank-no {
  width: 26px;
  text-align: center;
  color: var(--color-text-secondary);
  flex-shrink: 0;
}

.crown-1 {
  font-size: 16px;
}

.crown-2,
.crown-3 {
  font-size: 13px;
  opacity: 0.85;
}

.rank-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rank-value {
  font-weight: 700;
  color: #2563eb;
  font-variant-numeric: tabular-nums;
}

.hot-list {
  display: flex;
  flex-direction: column;
  /* 与左栏账号排行等高，20 条内部滚动补齐不留空 */
  max-height: 640px;
  overflow-y: auto;
}

.hot-row {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 64px;
  padding: 8px 6px;
  border-radius: 8px;
  cursor: pointer;
}

.hot-row:nth-child(odd) {
  background: #f8fafc;
}

.hot-row:hover {
  background: #eef2ff;
}

.hot-thumb {
  width: 36px;
  height: 48px;
  border-radius: 6px;
  overflow: hidden;
  background: #f1f5f9;
  flex-shrink: 0;
}

.hot-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.hot-thumb-ph {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
  color: #cbd5e1;
  font-weight: 700;
}

.hot-main {
  flex: 1;
  min-width: 0;
}

.hot-title {
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hot-meta {
  font-size: 12px;
  color: #94a3b8;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-top: 2px;
}

.hot-heat {
  flex-shrink: 0;
  font-size: 13px;
  font-weight: 700;
  color: #f97316;
  font-variant-numeric: tabular-nums;
}

.bottom-row {
  margin-top: 0;
}

.bottom-row :deep(.ant-col) {
  display: flex;
}

.fill-card {
  width: 100%;
  display: flex;
  flex-direction: column;
}

.fill-card :deep(.ant-card-body) {
  flex: 1;
}
</style>

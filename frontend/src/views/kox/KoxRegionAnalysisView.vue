<template>
  <PageWrapper :title="pageTitle" subtitle="区域 / 账号标签聚合双表">
    <template #extra>
      <a-radio-group v-model:value="quick" size="small" @change="onQuickChange">
        <a-radio-button value="7">近7天</a-radio-button>
        <a-radio-button value="30">近30天</a-radio-button>
      </a-radio-group>
      <a-range-picker v-model:value="range" size="small" @change="onRangeChange" />
<a-button size="small" :type="rangeDirty ? 'primary' : 'default'" style="margin-left: 8px; flex: none" @click="applyRange">搜索</a-button>
      <a-select
        v-model:value="accountType"
        size="small"
        style="width: 120px"
        allow-clear
        placeholder="账号类型"
        :options="[
          { label: '全部类型', value: '' },
          { label: 'KOS', value: 'KOS' },
          { label: 'KOB', value: 'KOB' },
          { label: 'KOC', value: 'KOC' },
        ]"
        @change="reload"
      />
      <a-button size="small" type="primary" @click="exportAll">导出数据</a-button>
    </template>

    <a-card size="small" :bordered="false">
      <template #title>
        <div class="sec-head"><span class="bar"></span>{{ isDf ? '区域数据排行' : '区域排行' }}</div>
      </template>
      <a-table
        :columns="regionColumns"
        :data-source="dfRegionRows"
        :loading="loading"
        :pagination="false"
        :scroll="{ x: isDf ? 1900 : 1900 }"
        size="small"
        row-key="name"
      >
        <template #bodyCell="{ column, record, index }">
          <template v-if="column.key === 'rank'">
            <span :class="['rank-badge', typeof record.rank === 'number' && record.rank <= 3 ? `top${record.rank}` : '']">
              {{ record.rank ?? (index < 3 ? CROWNS[index] : index + 1) }}
            </span>
          </template>
          <template v-else-if="isDf && column.key === 'ad_fee'">
            {{ record.ad_fee == null ? '—' : '¥' + Number(record.ad_fee).toLocaleString() }}
          </template>
          <template v-else-if="isMdd && column.key === 'fee_alloc'">
            ¥{{ Number(record.fee_alloc || 0).toLocaleString() }}
          </template>
        </template>
      </a-table>
    </a-card>

    <a-card v-if="!isDf" size="small" :bordered="false">
      <template #title>
        <div class="sec-head"><span class="bar"></span>按账号标签排行</div>
      </template>
      <a-table
        :columns="tagColumns"
        :data-source="rows.tags"
        :loading="loading"
        :pagination="false"
        :scroll="{ x: 1560 }"
        size="small"
        row-key="name"
      >
        <template #bodyCell="{ column, record, index }">
          <template v-if="column.key === 'rank'">
            <span :class="['rank-badge', index < 3 ? `top${index + 1}` : '']">
              {{ index < 3 ? CROWNS[index] : index + 1 }}
            </span>
          </template>
        </template>
      </a-table>
    </a-card>

    <a-card v-else size="small" :bordered="false">
      <template #title>
        <div class="sec-head">
          <span class="bar"></span>区域投放情况
          <a-tooltip title="合计=星火聚光投流组织级数据（T+1 自动同步）；星火暂不支持按大区拆分投放，大区维度待开通后展示；一分钟回复率暂无数据通道">
            <QuestionCircleOutlined class="q-icon" />
          </a-tooltip>
        </div>
      </template>
      <a-table
        :columns="adColumns"
        :data-source="adRows"
        :loading="loading"
        :pagination="false"
        :scroll="{ x: 1500 }"
        size="small"
        row-key="region"
      >
        <template #bodyCell="{ column, record, index }">
          <template v-if="column.key === 'rank'">
            <span class="rank-badge">{{ index + 1 }}</span>
          </template>
          <template v-else-if="record[column.key] == null">—</template>
        </template>
      </a-table>
    </a-card>
  </PageWrapper>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { message } from 'ant-design-vue';
import dayjs from 'dayjs';
import { QuestionCircleOutlined } from '@ant-design/icons-vue';
import PageWrapper from '../../components/PageWrapper.vue';
import { getKoxRegionAdSnapshot, getKoxRegionAnalysis } from '../../api/kox';
import { useAuthStore } from '../../stores/auth';
import { exportExcel } from '../../utils/excel';

const props = defineProps({
  embeddedTitle: { type: String, default: '' },
});

const auth = useAuthStore();
const isDf = [7, 8].includes(Number(auth.currentBrandId));
const isTesla = Number(auth.currentBrandId) === 6;
const isMdd = Number(auth.currentBrandId) === 5;
const CROWNS = ['👑', '🥈', '🥉'];
const pageTitle = computed(() => props.embeddedTitle || '区域数据分析');

const quick = ref('7');
const range = ref([dayjs().subtract(6, 'day'), dayjs()]);
// 实际参与查询的区间：仅快捷档位或「搜索」按钮会更新，改日期不再即时生效
const appliedRange = ref([...range.value]);
// 自定义区间改完不立即查询，等「搜索」按钮提交（防只改开始日期触发混合区间）
function onRangeChange() {
  quick.value = undefined;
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
const accountType = ref(undefined);
const loading = ref(false);
const rows = ref({ regions: [], tags: [], metric_note: '' });
const adRows = ref([]);
const adMetricNote = ref('');
const r2 = (v) => Math.round(Number(v ?? 0) * 100) / 100;

const dfRegionRows = computed(() => {
  const orgFee = adRows.value[0]?.fee ?? null;
  const base = (rows.value.regions ?? []).map((r) => ({
    ...r,
    avg_view: r.note_cnt ? r2(r.view_sum / r.note_cnt) : 0,
    avg_interaction: r.note_cnt ? r2(r.interaction_sum / r.note_cnt) : 0,
  }));
  const s = (k) => base.reduce((acc, r) => acc + Number(r[k] ?? 0), 0);
  const national = base.find((r) => r.name === '全国');
  const rest = base.filter((r) => r.name !== '全国');
  const totalRow = national
    ? {
        ...national,
        avg_view: national.note_cnt ? r2(national.view_sum / national.note_cnt) : 0,
        avg_interaction: national.note_cnt ? r2(national.interaction_sum / national.note_cnt) : 0,
        rank: '-',
        is_total: true,
        ad_fee: orgFee,
      }
    : {
        name: '全国',
        is_total: true,
        rank: '-',
        kos_cnt: s('kos_cnt'),
        published_cnt: s('published_cnt'),
        unpublished_cnt: s('unpublished_cnt'),
        note_cnt: s('note_cnt'),
        avg_notes: s('kos_cnt') ? r2(s('note_cnt') / s('kos_cnt')) : 0,
        exposure_sum: s('exposure_sum'),
        avg_exposure: s('note_cnt') ? r2(s('exposure_sum') / s('note_cnt')) : 0,
        view_sum: s('view_sum'),
        avg_view: s('note_cnt') ? r2(s('view_sum') / s('note_cnt')) : 0,
        interaction_sum: s('interaction_sum'),
        avg_interaction: s('note_cnt') ? r2(s('interaction_sum') / s('note_cnt')) : 0,
        ces_sum: s('ces_sum'),
        avg_ces: s('note_cnt') ? r2(s('ces_sum') / s('note_cnt')) : 0,
        pm_inquiries: s('pm_inquiries'),
        pm_openings: s('pm_openings'),
        pm_leads: s('pm_leads'),
        clue_total: s('clue_total'),
        organic_leads: s('organic_leads'),
        ads_leads: s('ads_leads'),
        // Morgandada 投流花费：全国=各区域分摊值加总（此前漏算恒显 ¥0）
        fee_alloc: s('fee_alloc'),
        ad_fee: orgFee,
      };
  const ranked = rest.map((r, i) => ({ ...r, rank: i + 1, ad_fee: null }));
  // 特斯拉：全国行置底（客户 2026-10 指定，14 西二区之下）；东风保持全国总行在顶部
  return isTesla ? [...ranked, { ...totalRow, rank: '-' }] : [totalRow, ...ranked];
});

const numSorter = (field) => (a, b) => (a[field] ?? 0) - (b[field] ?? 0);
const col = (title, key, width = 92, fixed = false) => ({
  title,
  key,
  dataIndex: key,
  width,
  sorter: numSorter(key),
  fixed: fixed || undefined,
  align: key === 'name' ? 'left' : 'right',
});

const dfRegionColumns = computed(() => [
  { title: '排名', key: 'rank', width: 64, fixed: 'left' },
  col('区域', 'name', 110, true),
  col('KOS数', 'kos_cnt', 84),
  col('有发布', 'published_cnt', 84),
  col('无发布', 'unpublished_cnt', 84),
  col('笔记数量', 'note_cnt', 96),
  col('账号平均笔记', 'avg_notes', 116),
  col('曝光', 'exposure_sum', 104),
  col('笔记平均曝光', 'avg_exposure', 120),
  col('阅读', 'view_sum', 104),
  col('平均阅读', 'avg_view', 100),
  col('互动', 'interaction_sum', 96),
  col('平均互动', 'avg_interaction', 100),
  col('CES', 'ces_sum', 96),
  col('笔记平均CES', 'avg_ces', 116),
  col('私信进线数', 'pm_inquiries', 104),
  col('私信开口数', 'pm_openings', 104),
  col('私信留资数', 'pm_leads', 104),
  col('投流消费', 'ad_fee', 100),
]);

const adColumns = [
  { title: '排名', key: 'rank', width: 64, fixed: 'left' },
  col('区域', 'region', 110, true),
  col('投流消耗', 'fee', 110),
  col('投流账号数量', 'account_cnt', 116),
  col('投流笔记数', 'note_cnt', 108),
  col('一分钟回复率', 'reply_rate', 116),
  col('私信进线数', 'inquiries', 104),
  col('私信开口数', 'openings', 104),
  col('私信留资数', 'leads', 104),
  col('开口率', 'open_rate', 96),
  col('开口留资率', 'open_lead_rate', 110),
  col('进线成本', 'inquiry_cost', 100),
  col('开口成本', 'open_cost', 100),
  col('留资成本', 'lead_cost', 100),
];

const regionColumns = computed(() => (isDf ? dfRegionColumns.value : [
  { title: '排名', key: 'rank', width: 64, fixed: 'left' },
  col('区域', 'name', 110, true),
  col('KOS数', 'kos_cnt', 84),
  col('有发布', 'published_cnt', 84),
  col('无发布', 'unpublished_cnt', 84),
  col('笔记数量', 'note_cnt', 96),
  col('曝光', 'exposure_sum', 104),
  col('阅读', 'view_sum', 104),
  col('互动', 'interaction_sum', 96),
  // 特斯拉：CES/自然留资无专业号平台口径（KoxNote 存量弃用），不展示
  ...(isTesla
    ? []
    : [col('CES', 'ces_sum', 96),
       // Morgandada：广告/自然拆分列并入「广告线索」合计（2026-10-23 三数合一）；其余品牌保留拆分
       ...(isMdd ? [] : [col('广告线索', 'ads_leads', 96), col('自然线索', 'organic_leads', 96)])]),
  col('账号平均笔记', 'avg_notes', 116),
  col('笔记平均曝光', 'avg_exposure', 120),
  ...(isTesla ? [] : [col('笔记平均CES', 'avg_ces', 112)]),
  col('私信进线', 'pm_inquiries', 96),
  col('私信开口', 'pm_openings', 96),
  // Morgandada(5)：私信线索=线索分析新增线索合计（广告+自然，2026-10-23 客户拍板三数合一）；
  // 其余品牌维持私信留资（获客工具统计口径，与账号表现分析一致）——线索分析管道仅 brand5 有数据
  ...(isMdd ? [col('私信线索', 'clue_total', 96)] : [col('私信留资', 'pm_leads', 96)]),
  // Morgandada：投流花费=员工数据明细「投流金额」按账号 UID 真实归属（非曝光占比分摊）
  ...(isMdd ? [col('投流花费', 'fee_alloc', 110)] : []),
]));

const tagColumns = computed(() => [
  { title: '排名', key: 'rank', width: 64, fixed: 'left' },
  col('账号标签', 'name', 120, true),
  col('KOS数', 'kos_cnt', 84),
  col('有发布', 'published_cnt', 84),
  col('无发布', 'unpublished_cnt', 84),
  col('笔记数量', 'note_cnt', 96),
  col('曝光', 'exposure_sum', 104),
  col('阅读', 'view_sum', 104),
  col('互动', 'interaction_sum', 96),
  // 特斯拉：CES/自然留资无口径（聚光商业内容管理逐笔记口径不产 CES），不展示
  ...(isTesla ? [] : [col('CES', 'ces_sum', 96)]),
  col('账号平均笔记', 'avg_notes', 116),
  col('笔记平均曝光', 'avg_exposure', 120),
  ...(isTesla ? [] : [col('笔记平均CES', 'avg_ces', 112)]),
  col('私信进线', 'pm_inquiries', 96),
  col('私信开口', 'pm_openings', 96),
  // Morgandada(5)：私信线索=线索分析新增线索合计（2026-10-23 三数合一）；其余品牌维持私信留资
  ...(isMdd ? [col('私信线索', 'clue_total', 96)] : [col('私信留资', 'pm_leads', 96)]),
  ...(isTesla || isMdd ? [] : [col('广告线索', 'ads_leads', 96), col('自然线索', 'organic_leads', 96)]),
]);

function dateParams() {
  const p = { brandId: auth.currentBrandId ?? undefined };
  if (appliedRange.value?.[0]) {
    p.start = appliedRange.value[0].format('YYYY-MM-DD');
    p.end = appliedRange.value[1].format('YYYY-MM-DD');
  }
  if (accountType.value) p.accountType = accountType.value;
  return p;
}

async function reload() {
  loading.value = true;
  try {
    rows.value = await getKoxRegionAnalysis(dateParams());
    if (isDf) {
      const p = dateParams();
      const ad = await getKoxRegionAdSnapshot({
        brandId: auth.currentBrandId ?? 7,
        mode: 'live',
        start: p.start,
        end: p.end,
      });
      adRows.value = ad.list ?? [];
      adMetricNote.value = ad.metric_note ?? '';
    }
  } catch (e) {
    message.error(e.message || '加载区域数据失败');
  } finally {
    loading.value = false;
  }
}

function onQuickChange() {
  const days = Number(quick.value);
  range.value = [dayjs().subtract(days - 1, 'day'), dayjs()];
  appliedRange.value = [...range.value];
  reload();
}

const toRows = (list, nameKey) =>
  (list ?? []).map((r, i) => ({
    排名: i + 1,
    [nameKey]: r.name,
    KOS数: r.kos_cnt,
    有发布: r.published_cnt,
    无发布: r.unpublished_cnt,
    笔记数量: r.note_cnt,
    曝光: r.exposure_sum,
    阅读: r.view_sum,
    互动: r.interaction_sum,
    ...(isTesla ? {} : { CES: r.ces_sum }),
    账号平均笔记: r.avg_notes,
    笔记平均曝光: r.avg_exposure,
    ...(isTesla ? {} : { 笔记平均CES: r.avg_ces }),
    私信进线: r.pm_inquiries,
    私信开口: r.pm_openings,
    私信线索: r.clue_total,
    ...(isTesla || isMdd ? {} : { 广告线索: r.ads_leads ?? 0, 自然线索: r.organic_leads ?? 0 }),
    ...(isMdd ? { 投流花费: r.fee_alloc } : {}),
  }));

function exportAll() {
  if (isDf) {
    exportExcel(
      [
        {
          name: '区域数据排行',
          rows: dfRegionRows.value.map((r, i) => ({
            排名: i + 1,
            区域: r.name,
            KOS数: r.kos_cnt,
            有发布: r.published_cnt,
            无发布: r.unpublished_cnt,
            笔记数量: r.note_cnt,
            账号平均笔记: r.avg_notes,
            曝光: r.exposure_sum,
            笔记平均曝光: r.avg_exposure,
            阅读: r.view_sum,
            平均阅读: r.avg_view,
            互动: r.interaction_sum,
            平均互动: r.avg_interaction,
            CES: r.ces_sum,
            笔记平均CES: r.avg_ces,
            私信进线数: r.pm_inquiries,
            私信开口数: r.pm_openings,
            私信留资数: r.pm_leads,
            投流消费: r.ad_fee == null ? '—' : r.ad_fee,
          })),
        },
        {
          name: '区域投放情况',
          rows: adRows.value.map((r, i) => ({
            排名: i + 1,
            区域: r.region,
            投流消耗: r.fee,
            投流账号数量: r.account_cnt ?? '—',
            投流笔记数: r.note_cnt ?? '—',
            '一分钟回复率': r.reply_rate ?? '—',
            私信进线数: r.inquiries,
            私信开口数: r.openings,
            私信留资数: r.leads,
            开口率: r.open_rate ?? '—',
            开口留资率: r.open_lead_rate ?? '—',
            进线成本: r.inquiry_cost ?? '—',
            开口成本: r.open_cost ?? '—',
            留资成本: r.lead_cost ?? '—',
          })),
        },
      ],
      '区域数据排行',
    );
    return;
  }
  exportExcel(
    [
      { name: '区域排行', rows: toRows(rows.value.regions, '区域') },
      { name: '账号标签排行', rows: toRows(rows.value.tags, '账号标签') },
    ],
    '区域数据分析',
  );
}

onMounted(reload);
</script>

<style scoped>
.sec-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.sec-head .bar {
  width: 4px;
  height: 14px;
  border-radius: 2px;
  background: #3456e6;
  display: inline-block;
}

.q-icon {
  color: #94a3b8;
  font-size: 13px;
  cursor: help;
}

.rank-badge {
  font-variant-numeric: tabular-nums;
}

.rank-badge.top1 {
  font-size: 15px;
}

.rank-badge.top2,
.rank-badge.top3 {
  font-size: 13px;
}

.metric-note {
  padding: 8px 4px;
  color: #94a3b8;
  font-size: 12px;
}
</style>

<template>
  <PageWrapper title="账号表现" :subtitle="isMdd ? 'KOS 账号综合排序' : isDf ? '账号表现与私信转化' : '按 KOS 留资分层排序'">
    <template #extra>
      <a-radio-group v-model:value="quick" size="small" @change="onQuickChange">
        <a-radio-button value="7">近7天</a-radio-button>
        <a-radio-button value="30">近30天</a-radio-button>
      </a-radio-group>
      <a-range-picker v-model:value="range" size="small" @change="onFilterChange" />
<a-button size="small" :type="rangeDirty ? 'primary' : 'default'" style="margin-left: 8px; flex: none" @click="applyRange">搜索</a-button>
      <a-select
        v-model:value="regionName"
        size="small"
        style="width: 130px"
        allow-clear
        placeholder="大区"
        :options="regionOptions"
        @change="onFilterChange"
      />
      <a-select
        v-if="!isDf"
        v-model:value="accountType"
        size="small"
        style="width: 110px"
        allow-clear
        placeholder="账号类型"
        :options="[
          { label: '全部类型', value: '' },
          { label: 'KOS', value: 'KOS' },
          { label: 'KOB', value: 'KOB' },
          { label: 'KOC', value: 'KOC' },
        ]"
        @change="onFilterChange"
      />
      <a-select
        v-if="!isDf"
        v-model:value="tag"
        mode="multiple"
        size="small"
        style="min-width: 150px"
        allow-clear
        placeholder="账号标签"
        :max-tag-count="1"
        :options="tagOptions"
        @change="onFilterChange"
      />
      <a-input-search
        v-model:value="keyword"
        size="small"
        style="width: 180px"
        placeholder="账号名称搜索"
        allow-clear
        @search="onFilterChange"
        @change="(e) => { if (!e.target.value) onFilterChange(); }"
      />
      <a-button size="small" @click="exportUnlinked">导出未关联门店账号</a-button>
      <a-button size="small" type="primary" @click="exportDetail">导出数据明细</a-button>
    </template>

    <div v-if="!isDf" class="tier-strip">
      <div
        v-for="t in tierStat"
        :key="t.key"
        class="tier-pill"
        :style="{ borderColor: t.color, background: `${t.color}14` }"
      >
        <span class="tier-dot" :style="{ background: t.color }"></span>
        <b>{{ t.label }}</b>
        <span class="tier-count">{{ t.count }}</span>
      </div>
    </div>

    <a-card size="small" :bordered="false">
      <a-table
        :class="{ 'mdd-table': isMdd, 'acc-table-tight': isTesla }"
        :columns="columns"
        :data-source="list"
        :loading="loading"
        :pagination="pagination"
        :scroll="tableScroll"
        :sticky="tableSticky"
        size="small"
        row-key="account_id"
        @change="onTableChange"
      >
        <template #bodyCell="{ column, record, index }">
          <template v-if="column.key === 'rank'">
            <span :class="['rank-badge', pagination.current === 1 && index < 3 ? `top${index + 1}` : '']">
              {{ pagination.current === 1 && index < 3 ? CROWNS[index] : (pagination.current - 1) * pagination.pageSize + index + 1 }}
            </span>
          </template>
          <template v-else-if="column.key === 'nickname'">
            <span class="acc-cell">
              <a-avatar v-if="record.avatar" :src="record.avatar" :size="30" class="acc-avatar" />
              <a-avatar v-else :size="30" class="acc-avatar acc-avatar-ph">{{ (record.nickname || '#').slice(0, 1) }}</a-avatar>
              <span :class="isMdd ? 'acc-main' : ''">
                <a class="acc-name" :href="record.author_url || 'javascript:;'" target="_blank" rel="noreferrer">{{ record.nickname }}</a>
                <span v-if="isMdd && record.store_name" class="acc-store">{{ record.store_name }}</span>
              </span>
            </span>
          </template>
          <template v-else-if="column.key === 'tier'">
            <span class="tier-tag" :style="{ background: record.tier_color }">{{ record.tier_label }}</span>
          </template>
          <template v-else-if="column.key === 'store'">
            <span class="store-cell">{{ record.region_name ?? '-' }} · {{ record.store_name ?? '-' }}</span>
          </template>
          <template v-else-if="column.key === 'action'">
            <a @click="viewContent(record)">查看内容</a>
          </template>
        </template>
      </a-table>
    </a-card>
  </PageWrapper>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { message } from 'ant-design-vue';
import { useRoute, useRouter } from 'vue-router';
import dayjs from 'dayjs';
import PageWrapper from '../../components/PageWrapper.vue';
import { getKoxAccountRanking, getKoxAccounts } from '../../api/kox';
import { useAuthStore } from '../../stores/auth';
import { exportExcel } from '../../utils/excel';

const auth = useAuthStore();
const router = useRouter();
const route = useRoute();
const isDf = computed(() => [7, 8].includes(Number(auth.currentBrandId)));
const isTesla = computed(() => Number(auth.currentBrandId) === 6);
const isMdd = computed(() => Number(auth.currentBrandId) === 5);
const CROWNS = ['👑', '🥈', '🥉'];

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
  onFilterChange();
}
const regionName = ref(undefined);
const accountType = ref(undefined);
const tag = ref([]);
const keyword = ref('');
const regionOptions = ref([]);
const tagOptions = ref([]);
const loading = ref(false);
const list = ref([]);
const tierStat = ref([]);
const data = ref({ metric_note: '', metric_source: '' });
const isWeeklySnap = computed(() => String(data.value.metric_source || '').startsWith('weekly_snapshot'));
const pagination = ref({ current: 1, pageSize: 20, total: 0, showSizeChanger: true, pageSizeOptions: ['20', '50', '100'] });
// 列头服务端排序状态（metric=行字段名，order=ascend/descend）
const sortField = ref('');
const sortOrder = ref('descend');

// 宽表（特斯拉/东风多列）启用横向滚动；Morgandada 精简列：自然表高随内容撑开（页面级滚动），
// 表头用 CSS sticky 跟随滚动容器，修复「固定 560px 表体截断内容 + 下方大片空白」
// 特斯拉：列距收紧后横向滚动收窄 + 表头吸顶（客户 2026-10）
const tableScroll = computed(() => {
  if (isMdd.value) return undefined;
  if (isTesla.value) return { x: 1500 };
  return { x: 2300 };
});
const tableSticky = computed(() => (isTesla.value ? { offsetHeader: 56 } : undefined));

const ncol = (title, key, width = 96) => ({
  title,
  key,
  dataIndex: key,
  width,
  sorter: true, // 服务端排序（onTableChange 带 metric/order 重新请求全量排序）
  align: 'right',
});

const columns = computed(() => {
  if (isMdd.value) {
    // Morgandada：对齐客户看板「账号表现分析」——KOS 账号综合排序（CES/新粉率/私信三件套/内容），一屏放下无横向滚动
    // 弹性宽度给「账号」列（窗口拉伸时只有账号列变宽）；其余列固定宽 + 表头不换行
    return [
      { title: '排名', key: 'rank', width: 60 },
      { title: '账号', key: 'nickname' },
      { title: '分层', key: 'tier', dataIndex: 'tier_label', width: 84 },
      ncol('CES综合得分', 'ces', 104),
      { title: '账号类型', key: 'account_type', dataIndex: 'account_type', width: 90 },
      ncol('私信进线数', 'pm_inquiries', 100),
      ncol('私信开口数', 'pm_openings', 100),
      // Morgandada 2026-10-23 拍板：私信留资/广告线索/自然线索三数合一为「私信线索」=商业+自然（线索分析合计）
      ncol('私信线索', 'pm_leads_total', 100),
      ncol('内容发布数', 'item_cnt', 104),
      ncol('内容曝光数', 'exposure_sum', 120),
      { title: '操作', key: 'action', width: 80 },
    ];
  }
  if (isDf.value) {
    return [
      { title: '排名', key: 'rank', width: 64, fixed: 'left' },
      { title: '账号', key: 'nickname', dataIndex: 'nickname', width: 190, fixed: 'left' },
      ncol('笔记质量', 'note_quality', 92),
      ncol('私信进线数', 'pm_inquiries', 104),
      ncol('私信开口数', 'pm_openings', 104),
      ncol('私信留资数', 'pm_leads', 104),
      ncol('内容发布数', 'item_cnt', 104),
      ncol('内容互动数', 'interaction_sum', 104),
      ncol('内容曝光数', 'exposure_sum', 110),
      ncol('内容阅读数', 'view_sum', 110),
      ncol('内容点赞数', 'likes_sum', 110),
      ncol('内容评论数', 'comments_sum', 110),
      ncol('内容分享数', 'shares_sum', 110),
      ncol('内容收藏数', 'collects_sum', 110),
      { title: '大区', key: 'region', dataIndex: 'region_name', width: 100 },
      { title: '省份', key: 'province', dataIndex: 'province_name', width: 80 },
      { title: '所属经销商门店', key: 'store', dataIndex: 'store_name', width: 200, ellipsis: true },
      { title: '操作', key: 'action', width: 90, fixed: 'right' },
    ];
  }
  if (isTesla.value) {
    // 特斯拉：按客户 1009 批注只保留 进线/开口/留资/发布/曝光/阅读（点击）/互动
    return [
      { title: '排名', key: 'rank', width: 64, fixed: 'left' },
      { title: '账号', key: 'nickname', dataIndex: 'nickname', width: 200, fixed: 'left' },
      { title: '分层', key: 'tier', dataIndex: 'tier_label', width: 92, fixed: 'left' },
      ncol('私信进线', 'pm_inquiries'),
      ncol('私信开口', 'pm_openings'),
      ncol('私信留资', 'pm_leads'),
      ncol('内容发布数', 'item_cnt'),
      ncol('内容曝光数', 'exposure_sum', 110),
      ncol('阅读（点击）', 'view_sum', 110),
      ncol('内容互动数', 'interaction_sum', 104),
      { title: '所属门店/团队', key: 'store', width: 220 },
      { title: '操作', key: 'action', width: 90, fixed: 'right' },
    ];
  }
  return [
    { title: '排名', key: 'rank', width: 64, fixed: 'left' },
    { title: '账号', key: 'nickname', dataIndex: 'nickname', width: 200, fixed: 'left' },
    { title: '分层', key: 'tier', dataIndex: 'tier_label', width: 92, fixed: 'left' },
    { title: '账号标签', key: 'account_tag', dataIndex: 'account_tag', width: 100 },
    { title: '账号类型', key: 'account_type', dataIndex: 'account_type', width: 90 },
    ncol('私信进线', 'pm_inquiries'),
    ncol('私信开口', 'pm_openings'),
    ncol('私信留资', 'pm_leads'),
    ...(isWeeklySnap.value
      ? [ncol('总留资（未去重）', 'total_leads'), ncol('服务卡留资', 'service_card_leads'), ncol('个微复制留资', 'wecom_copy_leads')]
      : []),
    ncol('内容发布数', 'item_cnt'),
    ncol('内容曝光数', 'exposure_sum', 110),
    ncol('内容阅读数', 'view_sum', 110),
    ncol('内容点赞数', 'likes_sum', 110),
    ncol('内容收藏数', 'collects_sum', 110),
    ncol('内容评论数', 'comments_sum', 110),
    { title: '所属门店/团队', key: 'store', width: 220 },
    { title: '操作', key: 'action', width: 90, fixed: 'right' },
  ];
});

function dateParams() {
  const p = { brandId: auth.currentBrandId ?? undefined };
  if (appliedRange.value?.[0]) {
    p.start = appliedRange.value[0].format('YYYY-MM-DD');
    p.end = appliedRange.value[1].format('YYYY-MM-DD');
  }
  if (regionName.value) p.regionName = regionName.value;
  if (accountType.value) p.accountType = accountType.value;
  if (tag.value.length) p.tag = tag.value.join(',');
  if (keyword.value.trim()) p.keyword = keyword.value.trim();
  return p;
}

async function reload() {
  loading.value = true;
  try {
    const res = await getKoxAccountRanking({
      ...dateParams(),
      ...(sortField.value
        ? { metric: sortField.value, order: sortOrder.value === 'ascend' ? 'asc' : 'desc' }
        : isMdd.value
          ? { metric: 'pm_leads_total' }
          : {}),
      page: pagination.value.current,
      page_size: pagination.value.pageSize,
    });
    data.value = res;
    list.value = res.list ?? [];
    tierStat.value = res.tier_stat ?? [];
    pagination.value.total = res.total ?? 0;
  } catch (e) {
    message.error(e.message || '加载账号排行失败');
  } finally {
    loading.value = false;
  }
}

async function loadFacets() {
  try {
    const res = await getKoxAccounts({ brandId: auth.currentBrandId, page_size: 1 });
    regionOptions.value = (res.region_facets ?? []).map((r) => ({ label: r, value: r }));
    tagOptions.value = (res.tag_facets ?? []).map((t) => ({ label: t, value: t }));
  } catch {
    /* 忽略筛选项错误 */
  }
}

function onFilterChange() {
  pagination.value.current = 1;
  reload();
}

function onTableChange(pag, filters, sorter) {
  pagination.value.current = pag.current;
  pagination.value.pageSize = pag.pageSize;
  // 列头排序：服务端全量排序（点同一列切换升/降序，点「排名」列或取消排序恢复默认留资排序）
  if (sorter && sorter.field && sorter.order) {
    if (sorter.field !== sortField.value || sorter.order !== sortOrder.value) {
      pagination.value.current = 1;
    }
    sortField.value = String(sorter.field);
    sortOrder.value = sorter.order;
  } else if (sortField.value) {
    sortField.value = '';
    sortOrder.value = 'descend';
    pagination.value.current = 1;
  }
  reload();
}

function onQuickChange() {
  const days = Number(quick.value);
  range.value = [dayjs().subtract(days - 1, 'day'), dayjs()];
  appliedRange.value = [...range.value];
  pagination.value.current = 1;
  reload();
}

function viewContent(record) {
  router.push({
    path: '/kox_df/operation-analysis/note-ranking',
    query: { author: record.nickname },
  });
}

async function exportUnlinked() {
  // 导出未关联门店的账号（storeName 为空），供客户比对补全归属
  const all = [];
  let page = 1;
  for (;;) {
    const res = await getKoxAccounts({
      brandId: auth.currentBrandId ?? 2,
      unlinked: 1,
      status: 'enabled',
      page,
      page_size: 100,
    });
    const l = res.list ?? [];
    all.push(...l);
    if (!l.length || all.length >= (res.total ?? 0)) break;
    page += 1;
  }
  if (!all.length) {
    message.info('当前没有未关联门店的账号');
    return;
  }
  exportExcel(
    all.map((a, i) => ({
      序号: i + 1,
      账号昵称: a.nickname,
      UID: a.authorId,
      账号类型: a.accountType,
      大区: a.regionName ?? '',
      销售区域: a.saleArea ?? '',
      状态: a.status,
      当前门店: a.storeName ?? '',
    })),
    '未关联门店账号',
  );
  message.success(`已导出 ${all.length} 个未关联门店账号`);
}

async function exportDetail() {
  // 客户 2026-10：导出全量账号（循环拉取所有分页），不再只导当前页 20 条
  const all = [];
  let page = 1;
  for (;;) {
    const res = await getKoxAccountRanking({
      ...dateParams(),
      ...(isMdd.value ? { metric: 'pm_leads_total' } : {}),
      page,
      page_size: 100,
    });
    const l = res.list ?? [];
    all.push(...l);
    if (!l.length || all.length >= (res.total ?? 0)) break;
    page += 1;
  }
  const rows = all.map((r, i) => ({
    排名: i + 1,
    账号: r.nickname,
    ...(isMdd.value ? { CES综合得分: r.ces, 新粉率: r.fans_rate } : { 分层: r.tier_label }),
    ...(isTesla.value
      ? {}
      : { 账号标签: r.account_tag ?? '', 账号类型: r.account_type }),
    私信进线: r.pm_inquiries,
    私信开口: r.pm_openings,
    ...(isMdd.value ? { 私信线索: r.pm_leads_total } : { 私信留资: r.pm_leads }),
    ...(isTesla.value
      ? {}
      : r.total_leads != null
        ? { 总留资: r.total_leads, 服务卡留资: r.service_card_leads ?? 0, 个微复制留资: r.wecom_copy_leads ?? 0 }
        : {}),
    内容发布数: r.item_cnt,
    内容曝光数: r.exposure_sum,
    ...(isTesla.value
      ? { 阅读点击: r.view_sum, 内容互动数: r.interaction_sum }
      : { 内容阅读数: r.view_sum, 内容点赞数: r.likes_sum, 内容收藏数: r.collects_sum, 内容评论数: r.comments_sum }),
    所属门店: r.store_name ?? '',
    大区: r.region_name ?? '',
  }));
  exportExcel([{ name: '账号排行', rows }], '账号排行明细');
}

onMounted(() => {
  // 总览「账号排行」卡跳转携带的筛选
  if (route.query.start && route.query.end) {
    range.value = [dayjs(route.query.start), dayjs(route.query.end)];
    appliedRange.value = [...range.value];
    quick.value = '';
  }
  if (route.query.tag) tag.value = String(route.query.tag).split(',').filter(Boolean);
  if (route.query.regionName) regionName.value = route.query.regionName;
  loadFacets();
  reload();
});
</script>

<style scoped>
/* Morgandada：表头不换行（一行展开），滚动时表头吸顶（位于分层条下方 ~42px） */
.mdd-table :deep(.ant-table-thead > tr > th) {
  white-space: nowrap;
  position: sticky;
  top: 42px;
  z-index: 2;
}

/* 特斯拉：表头吸顶（sticky 表头）+ 列距收紧（客户 2026-10） */
.acc-table-tight :deep(.ant-table-thead > tr > th) {
  white-space: nowrap;
}
.acc-table-tight :deep(.ant-table-tbody > tr > td),
.acc-table-tight :deep(.ant-table-thead > tr > th) {
  padding: 5px 8px;
}
/* antd sticky 表头吸顶时避开顶部导航 */
.acc-table-tight :deep(.ant-table-sticky-holder) {
  top: 56px;
}

.tier-strip {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 12px;
  /* 客户批注「置顶?」：分层筛选条固定在可视区顶部，翻页/滚动恒可见 */
  position: sticky;
  top: 0;
  z-index: 3;
  background: #fff;
  padding: 6px 0;
}

.tier-pill {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 12px;
  border: 1px solid;
  border-radius: 16px;
  font-size: 13px;
  background: #fff;
}

.tier-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  display: inline-block;
}

.tier-count {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.tier-hint {
  color: #94a3b8;
  font-size: 12px;
  margin-left: 4px;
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

.acc-cell {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.acc-avatar {
  flex: 0 0 auto;
}

.acc-avatar-ph {
  background: #eef4ff;
  color: #3456e6;
  font-size: 13px;
}

.acc-name {
  color: #1e293b;
}

.acc-name:hover {
  color: #3456e6;
}

.acc-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.3;
}

.acc-store {
  font-size: 12px;
  color: #94a3b8;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tier-tag {
  display: inline-block;
  padding: 2px 10px;
  border-radius: 10px;
  color: #fff;
  font-size: 12px;
}

.store-cell {
  color: var(--color-text-secondary);
  font-size: 12px;
}
</style>

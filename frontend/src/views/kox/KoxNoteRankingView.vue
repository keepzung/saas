<template>
  <PageWrapper title="笔记排行" subtitle="笔记内容表现排行与关键词洞察">
    <template #filters>
      <FilterTopbar>
        <a-select
          v-model:value="typeFilter"
          size="small"
          style="width: 120px"
          :options="typeOptions"
          @change="onFilterChange"
        />
        <a-select
          v-if="!isMdd"
          v-model:value="modelFilter"
          size="small"
          style="width: 130px"
          :options="modelOptions"
          @change="onFilterChange"
        />
        <a-radio-group v-model:value="days" size="small" @change="onDaysChange">
          <a-radio-button :value="7">近7天</a-radio-button>
          <a-radio-button :value="30">近30天</a-radio-button>
        </a-radio-group>
        <a-range-picker
          v-model:value="dateRange"
          size="small"
          value-format="YYYY-MM-DD"
          style="width: 240px"
          :placeholder="['开始日期', '结束日期']"
          @change="onDateRangeChange"
        />
        <a-button size="small" :type="rangeDirty ? 'primary' : 'default'" style="margin-left: 8px; flex: none" @click="applyRange">搜索</a-button>
        <a-input-search
          v-model:value="keyword"
          size="small"
          style="width: 180px"
          placeholder="输入关键字"
          allow-clear
          @search="onFilterChange"
        />
        <a-input-search
          v-model:value="authorKw"
          size="small"
          style="width: 160px"
          placeholder="输入作者昵称"
          allow-clear
          @search="onFilterChange"
        />
        <a-select
          v-model:value="regionFilter"
          size="small"
          style="width: 130px"
          :options="regionOptions"
          @change="onFilterChange"
        />
        <a-select
          v-model:value="tagFilter"
          mode="multiple"
          size="small"
          style="width: 170px"
          placeholder="账号标签"
          :max-tag-count="1"
          :options="tagOptions"
          allow-clear
          @change="onFilterChange"
        />
      </FilterTopbar>
    </template>

    <div class="overview-blocks">
      <div v-for="b in blocks" :key="b.label" class="block-card">
        <div class="block-content">
          <div class="block-value">{{ b.value }}</div>
          <div class="block-label">
            <a-tooltip v-if="b.tip" :title="b.tip">
              <span>{{ b.label }}<sup style="color: #3456e6">*</sup></span>
            </a-tooltip>
            <template v-else>{{ b.label }}</template>
          </div>
        </div>
      </div>
    </div>

    <!-- marketineok(1) 演示：柱状图独占一行，词云+环形图第二行并排（brand1-layout 见样式；其他品牌保持三卡一行） -->
    <div class="wc-model-row" :class="{ 'brand1-layout': isBrand1 }">
      <a-card v-if="!isDf && !isTesla" :bordered="false" size="small" title="内容类型效率对比分析" class="type-eff-card">
        <div ref="typeEffEl" class="type-efficiency-chart" />
      </a-card>

      <a-card v-if="mode === 'real'" :bordered="false" size="small" class="wordcloud-card">
      <template #title>
        <div class="card-header">
          <span class="bar"></span>
          <span class="title">内容关键词词云</span>
          <a-radio-group v-model:value="wcSource" size="small" class="wc-tabs" @change="loadWordcloud">
            <a-radio-button value="title">内容词云（标题）</a-radio-button>
            <a-radio-button v-if="isTesla" value="comments">用户词云（评论）</a-radio-button>
          </a-radio-group>
          <a-radio-group v-model:value="wcMetric" size="small" class="wc-tabs" @change="renderWordcloud">
            <a-radio-button value="count">按篇数</a-radio-button>
            <a-radio-button value="engagement">按互动</a-radio-button>
          </a-radio-group>
          <span v-if="wcTotalTexts" class="muted mini">基于 {{ wcTotalTexts }} 条{{ wcSource === 'comments' ? '评论' : '笔记标题' }} · 点击词语可筛选内容列表</span>
        </div>
      </template>
      <div v-show="wcMode === 'cloud'" ref="wordcloudEl" class="wordcloud-chart" :class="{ tall: isTesla }" />
      <div v-if="wcMode === 'bar'" class="wc-fallback">
        <div v-for="w in wcWords.slice(0, 30)" :key="w.word" class="wc-bar-row" @click="onWordClick(w.word)">
          <span class="wc-word">{{ w.word }}</span>
          <div class="wc-bar-track"><div class="wc-bar" :style="{ width: wcBarPct(w) + '%' }"></div></div>
          <span class="wc-val">{{ wcMetric === 'count' ? w.count : fmt(w.engagement) }}</span>
        </div>
        <div v-if="!wcWords.length" class="muted mini">暂无数据</div>
      </div>
      <div v-if="wcMode === 'cloud' && !wcWords.length" class="muted mini" style="padding: 20px">暂无数据</div>
      </a-card>

      <a-card v-if="!isDf && !isMdd" :bordered="false" size="small" :title="isBrand1 ? '提及品类分布' : '提及车型分布'" class="mention-model-card">
        <div ref="modelPieEl" class="mention-model-chart" />
      </a-card>
    </div>

    <a-card v-if="isDf" :bordered="false" size="small" class="ces-top-card">
      <template #title>
        <div class="card-header">
          <span class="bar"></span>
          <span class="title">CES TOP10 笔记</span>
        </div>
      </template>
      <div class="ces-top-grid">
        <div v-for="(n, i) in cesTop" :key="n.id" class="ces-item">
          <span :class="['ces-rank', i < 3 ? `top${i + 1}` : '']">{{ i + 1 }}</span>
          <div class="ces-thumb">
            <img v-if="n.cover" :src="n.cover" loading="lazy" />
            <img v-else :src="`/images/kox-notes/note${(n.id % 5) + 1}.webp`" loading="lazy" />
          </div>
          <div class="ces-main">
            <div class="ces-title" :title="n.title">{{ n.title }}</div>
            <div class="ces-meta">@{{ n.author }} · {{ n.publishTime }}</div>
          </div>
          <span class="ces-badge">CES</span>
          <span class="ces-value">{{ n.ces }}</span>
        </div>
        <div v-if="!cesTop.length" class="empty-feed">暂无数据</div>
      </div>
    </a-card>

    <a-card v-if="isMdd" :bordered="false" size="small">
      <template #title>
        <div class="card-header">
          <span class="bar"></span>
          <span class="title">合规内容 / 违规内容检测</span>
          <a-radio-group v-model:value="complianceState" size="small" class="wc-tabs" @change="onComplianceStateChange">
            <a-radio-button value="all">全部内容</a-radio-button>
            <a-radio-button value="ok">合规内容</a-radio-button>
            <a-radio-button value="violation">违规内容</a-radio-button>
          </a-radio-group>
          <span class="muted mini">违禁词库规则扫描（标题+正文），仅供参考</span>
        </div>
      </template>
      <div class="compliance-stats">
        <div class="block-card"><div class="block-content"><div class="block-value">{{ complianceSummary.total }}</div><div class="block-label">检测笔记</div></div></div>
        <div class="block-card"><div class="block-content"><div class="block-value" style="color:#16a34a">{{ complianceSummary.ok }}</div><div class="block-label">合规内容</div></div></div>
        <div class="block-card"><div class="block-content"><div class="block-value" style="color:#dc2626">{{ complianceSummary.violation }}</div><div class="block-label">违规内容</div></div></div>
      </div>
      <a-table
        :columns="complianceColumns"
        :data-source="complianceData?.list ?? []"
        :loading="complianceLoading"
        :pagination="{ pageSize: 8, showSizeChanger: false, size: 'small' }"
        row-key="note_id"
        size="small"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'title'">
            <div class="note-title-cell">
              <img v-if="record.cover_url" class="note-cover-img" :src="record.cover_url" alt="" referrerpolicy="no-referrer" />
              <div class="note-title-text">
                <a v-if="record.note_url" class="title-link" :href="record.note_url" target="_blank" rel="noreferrer">{{ record.title }}</a>
                <span v-else>{{ record.title }}</span>
                <div class="muted mini">@{{ record.author_name }} · {{ (record.publish_time || '').slice(0, 10) }}</div>
              </div>
            </div>
          </template>
          <template v-else-if="column.key === 'state'">
            <a-tag v-if="record.state === 'violation'" color="error">违规 {{ record.violation_cnt }} 处</a-tag>
            <a-tag v-else color="success">合规</a-tag>
          </template>
          <template v-else-if="column.key === 'violations'">
            <a-tooltip v-if="record.violations?.length" :title="record.violations.map((v) => `${v.group}：${v.word}`).join('、')">
              <span class="violation-words">{{ record.violations.map((v) => v.word).slice(0, 4).join('、') }}{{ record.violations.length > 4 ? '…' : '' }}</span>
            </a-tooltip>
            <span v-else class="muted mini">-</span>
          </template>
        </template>
      </a-table>
    </a-card>

    <a-card :bordered="false" size="small">
      <template #title>
        <div class="summary-row">
          <div class="left">
            <span class="bar"></span>
            <span class="list-title">内容列表</span>
            <span class="muted mini">共 {{ tableTotal }} 条</span>
          </div>
          <div class="right">
            <a-button size="small" :loading="exporting" @click="exportCsv">导出明细数据</a-button>
          </div>
        </div>
      </template>
      <a-table
        :columns="columns"
        :data-source="tableRows"
        :loading="loading"
        :scroll="{ x: 1030 }"
        :pagination="{
          total: tableTotal,
          current: page,
          pageSize: PAGE_SIZE,
          showSizeChanger: false,
          size: 'small',
        }"
        row-key="id"
        @change="onTableChange"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'title'">
            <div class="note-title-cell">
              <img v-if="record.cover" class="note-cover-img" :src="record.cover" alt="" referrerpolicy="no-referrer" @error="onCoverError(record)" />
              <span v-else-if="isMdd" class="note-cover-ph">暂无封面</span>
              <img v-else class="note-cover-img" :src="`/images/kox-notes/note${(record.id % 5) + 1}.webp`" loading="lazy" />
              <div class="note-title-text">
                <a class="title-link" @click="showDetail(record)">{{ record.title }}</a>
                <div class="muted mini">{{ record.publishTime }}</div>
              </div>
            </div>
          </template>
          <template v-else-if="column.key === 'tags'">
            <a-tag v-if="!isTesla" class="mini">{{ record.type }}</a-tag>
            <a-tag v-if="!isMdd" class="mini" color="blue">{{ record.model }}</a-tag>
            <a-tag class="mini" :color="record.accountType === 'KOS' ? 'green' : 'purple'">
              {{ record.accountType }}
            </a-tag>
          </template>
        </template>
      </a-table>
    </a-card>

    <a-card v-if="!isDf" :bordered="false" size="small">
      <template #title>
        <div class="summary-row">
          <div class="left">
            <span class="bar" style="background: #e15759"></span>
            <span class="list-title">内容违规检测</span>
          </div>
        </div>
      </template>

      <div class="violation-keyword-section">
        <div class="violation-scope-row">
          <span class="violation-keyword-label">违规关键词：</span>
          <a-input
            v-model:value="violationKw"
            size="small"
            style="width: 420px"
            placeholder="输入违规关键词，多个关键词用 / 分隔，如：虚假宣传/夸大功效/最低价"
          />
          <span style="color: #475569; font-size: 13px">检测范围：</span>
          <a-checkbox v-model:checked="scopeTitle">笔记标题</a-checkbox>
          <a-checkbox v-model:checked="scopeBody">笔记正文</a-checkbox>
          <a-tooltip title="口播文案分析，依赖对内容进行深度采集">
            <a-checkbox :checked="false" disabled>口播文案</a-checkbox>
          </a-tooltip>
          <a-button type="primary" size="small" :loading="detecting" style="margin-left: 12px" @click="detect">
            开始检测
          </a-button>
        </div>
      </div>

      <template v-if="detected">
        <div class="violation-summary">
          <div class="violation-stat-card">
            <div class="violation-stat-value">{{ detection.total }}</div>
            <div class="violation-stat-label">检测内容总数</div>
          </div>
          <div class="violation-stat-card">
            <div class="violation-stat-value" style="color: #e15759">{{ detection.bad }}</div>
            <div class="violation-stat-label">违规内容数</div>
          </div>
          <div class="violation-stat-card">
            <div class="violation-stat-value" style="color: #d97706">{{ detection.rate }}%</div>
            <div class="violation-stat-label">违规率</div>
          </div>
          <div class="violation-stat-card">
            <div class="violation-stat-value" style="color: #36b37e">{{ detection.good }}</div>
            <div class="violation-stat-label">合规内容数</div>
          </div>
        </div>

        <div class="violation-sub-title">
          违规内容明细
          <span class="violation-sub-count">共 {{ detection.rows.length }} 条</span>
        </div>
        <a-table
          v-if="detection.rows.length"
          :columns="violationColumns"
          :data-source="detection.rows"
          :pagination="{ pageSize: 5, size: 'small', showSizeChanger: false }"
          row-key="id"
          size="small"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'keywords'">
              <span v-for="k in record.keywords" :key="k" class="violation-tag">{{ k }}</span>
            </template>
          </template>
        </a-table>
        <a-empty v-else description="未发现违规内容" :image-style="{ height: '48px' }" style="padding: 24px 0" />
      </template>
      <a-alert
        v-else-if="detectError"
        type="warning"
        :message="detectError"
        show-icon
        style="margin-top: 8px"
      />
    </a-card>

    <a-modal
      v-model:open="detailOpen"
      :title="detail?.title || '内容详情'"
      :footer="null"
      width="640px"
    >
      <div v-if="detail" class="detail-body">
        <img class="detail-cover" :src="detail.cover" alt="" />
        <p class="detail-text">{{ detail.body }}</p>
        <div class="detail-meta muted mini">
          {{ detail.author }} · {{ detail.publishTime }} · 点赞 {{ detail.digg }} · 评论 {{ detail.comment }} ·
          收藏 {{ detail.collect }} · 分享 {{ detail.share }}
        </div>
      </div>
    </a-modal>
  </PageWrapper>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { message } from 'ant-design-vue';
import { useRoute } from 'vue-router';
import dayjs from 'dayjs';
import * as echarts from 'echarts';
import PageWrapper from '../../components/PageWrapper.vue';
import FilterTopbar from '../../components/FilterTopbar.vue';
import { getKoxAccounts, getKoxNotes, getKoxNotesSummary, getKoxWordcloud, getMddNoteCompliance } from '../../api/kox';
import { useAuthStore } from '../../stores/auth';

const auth = useAuthStore();
const route = useRoute();
const isDf = [7, 8].includes(Number(auth.currentBrandId));
// 特斯拉：内容分类 tag 意义有限 + 表单线索无笔记级数据源，按客户要求隐藏
const isTesla = computed(() => Number(auth.currentBrandId ?? 0) === 6);
const isMdd = computed(() => Number(auth.currentBrandId ?? 0) === 5);
// marketineok(1) 演示工作区：mock 的 MDD 数据以「品类」维度回填 modelTag，页面文案随之改品类
const isBrand1 = computed(() => Number(auth.currentBrandId ?? 0) === 1);
// 大众(4)：无数据时绝不回退演示（荣威假笔记对客户严重误导），如实空态
const isVw = computed(() => Number(auth.currentBrandId ?? 0) === 4);
const PAGE_SIZE = 10;
const EXPORT_ROW_CAP = 5000;

const TYPES = ['车型评测', '智能科技', '用车体验', '购车指南', '维保知识', '对比测评', '场景宣传', '用车避坑', '品牌对比', '新能源知识'];
const MODELS = ['D7', 'RX5', 'iMAX8', 'Ei5', 'RX9'];
const SELLING = ['划算', '好开', '黑科技', '能跑多远', '安全', '颜值', '空间够用', '省油', '充电快', '坐着舒服', '好操控', '内饰好看', '动力强', '配置多'];
const SCENES = ['上下班', '接送孩子', '周末出游', '长途旅行', '买菜代步', '回老家', '自驾游', '露营装备'];
const CONCERNS = ['牌子', '保值', '修车', '保养便宜'];
const CONTENT_KW = ['试过', '买车', '推荐', '值得买', '避坑', '优缺点', '对比', '测评', '真实感受', '车主', '提车'];

const TITLE_TPL = [
  (m, s) => `${m}提车三个月，${s}说说真实感受`,
  (m, s) => `${m} ${s}？车主实测${pickC(CONCERNS)}`,
  (m, s) => `预算内最${s}的选择，${m}一个月体验`,
  (m, s) => `${m} ${pickC(SCENES)}场景实测，${s}`,
  (m, s) => `试驾了三款车最后选${m}，就冲${s}`,
  (m, s) => `${m}车主${pickC(CONTENT_KW)}：${s}是真的`,
];
const BODY_TPL = [
  (m, s) => `开了两个月，主要${pickC(SCENES)}，${s}这点最满意。${pickC(CONCERNS)}方面也问过店里，整体觉得${m}在同级里性价比不错，推荐试驾。`,
  (m, s) => `当时对比了好几款，最后选${m}就是因为${s}。真实感受：日常通勤完全够用，${pickC(CONTENT_KW)}过的朋友应该懂。有问题欢迎评论区交流。`,
  (m, s) => `${pickC(SCENES)}一周，${m}的${s}表现超出预期。配置给得足，${pickC(CONCERNS)}成本也可控，准备推荐给同事。`,
];

function pickC(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

let seed = 42;
function rnd() {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
}
function rint(min, max) {
  return min + Math.floor(rnd() * (max - min));
}

const days = ref(30);
const dateRange = ref(null);
// 实际参与查询的区间：仅快捷档位或「搜索」按钮会更新，改日期不再即时生效
const appliedDateRange = ref(null);
// range-picker 带 value-format，模型是 'YYYY-MM-DD' 字符串；兼容历史 dayjs 值统一归一化
const fmtDay = (v) => (v && typeof v.format === 'function' ? v.format('YYYY-MM-DD') : v ? String(v) : '');
// 自定义区间改完不立即查询，等「搜索」按钮提交（防只改开始日期触发混合区间）
function onDateRangeChangeDraft() {
  /* 草稿态：不触发查询 */
}
const rangeDirty = computed(
  () =>
    !appliedDateRange.value?.[0] ||
    !dateRange.value?.[0] ||
    fmtDay(appliedDateRange.value[0]) !== fmtDay(dateRange.value[0]) ||
    fmtDay(appliedDateRange.value[1]) !== fmtDay(dateRange.value[1]),
);
function applyRange() {
  if (!dateRange.value?.[0] || !dateRange.value[1]) {
    message.warning('请选择完整的开始和结束日期');
    return;
  }
  if (fmtDay(dateRange.value[0]) > fmtDay(dateRange.value[1])) {
    message.warning('开始日期不能晚于结束日期');
    return;
  }
  appliedDateRange.value = [...dateRange.value];
  days.value = null;
  page.value = 1;
  onFilterChange();
}
const notes = ref([]);
const accounts = ref([]);
const loading = ref(false);
const page = ref(1);
const typeFilter = ref('全部');
const modelFilter = ref('全部车型');
const keyword = ref('');
const authorKw = ref('');
const regionFilter = ref('全部大区');
const regionFacets = ref([]);
const tagFilter = ref([]);
const tagOptions = ref([]);
const regionOptions = computed(() => [
  { value: '全部大区', label: '全部大区' },
  ...regionFacets.value.map((r) => ({ value: r, label: r })),
]);

async function loadRegionFacets() {
  try {
    const res = await getKoxAccounts({
      brandId: auth.currentBrandId ?? undefined,
      page_size: 1,
    });
    regionFacets.value = res.region_facets ?? [];
    tagOptions.value = (res.tag_facets ?? []).filter(Boolean).map((t) => ({ label: t, value: t }));
  } catch {
    regionFacets.value = [];
    tagOptions.value = [];
  }
}
const metric = ref('views');
const order = ref('descend');
const mode = ref('loading'); // 'loading' | 'real' | 'demo'
const realTotal = ref(0);
const realFacets = ref({ categories: [], models: [] });
const summaryData = ref(null);

// ─── Morgandada 合规检测 ───
const complianceData = ref(null);
const complianceLoading = ref(false);
const complianceState = ref('all');
function onComplianceStateChange() {
  loadCompliance();
}
const complianceSummary = computed(() => ({
  total: complianceData.value?.total ?? 0,
  ok: complianceData.value?.ok_cnt ?? 0,
  violation: complianceData.value?.violation_cnt ?? 0,
}));
const complianceColumns = [
  { title: '内容', key: 'title', width: 380 },
  { title: '检测状态', key: 'state', width: 100 },
  { title: '命中违禁词', key: 'violations', width: 220 },
  { title: '曝光数', dataIndex: 'exposure', key: 'exposure', width: 90, align: 'right' },
  { title: '阅读数', dataIndex: 'views', key: 'views', width: 90, align: 'right' },
  { title: '互动数', dataIndex: 'interaction', key: 'interaction', width: 90, align: 'right' },
];

const typeOptions = computed(() =>
  mode.value === 'real'
    ? [
        { value: '全部', label: '全部类型' },
        ...realFacets.value.categories.map((t) => ({ value: t, label: t })),
      ]
    : [
        { value: '全部', label: '全部类型' },
        ...TYPES.map((t) => ({ value: t, label: t })),
      ],
);
const modelOptions = computed(() =>
  mode.value === 'real'
    ? [
        { value: '全部车型', label: isBrand1.value ? '全部品类' : '全部车型' },
        ...realFacets.value.models.map((m) => ({ value: m, label: m })),
      ]
    : [
        { value: '全部车型', label: isBrand1.value ? '全部品类' : '全部车型' },
        ...MODELS.map((m) => ({ value: m, label: m })),
      ],
);

const columns = computed(() => [
  { key: 'title', title: '标题', width: 200 },
  { title: '发布者', dataIndex: 'author', width: 100, ellipsis: true },
  { key: 'tags', title: isTesla.value ? '车型 / 账号类型' : isMdd.value ? '内容 / 账号类型' : isBrand1.value ? '内容 / 品类 / 账号类型' : '内容 / 车型 / 账号类型', width: 140 },
  { title: '点赞', dataIndex: 'digg', width: 62, sorter: true },
  { title: '评论', dataIndex: 'comment', width: 62, sorter: true },
  { title: '分享', dataIndex: 'share', width: 62, sorter: true },
  { title: '收藏', dataIndex: 'collect', width: 62, sorter: true },
  { title: '阅读', dataIndex: 'view', width: 72, sorter: true, defaultSortOrder: 'descend' },
  { title: '曝光', dataIndex: 'exposure', width: 76, sorter: true },
  // Morgandada(5)：笔记私信三数=MCC 笔记明细分析私信列（私信咨询/开口/留资数，全量快照累计）；
  // 2026-10-26 客户要求恢复笔记级「留资」列（星火资产→笔记分析→笔记明细分析·私信留资数）
  ...(isMdd.value
    ? [
        { title: '进线', dataIndex: 'pmIn', width: 64 },
        { title: '开口', dataIndex: 'pmOpen', width: 64 },
        { title: '留资', dataIndex: 'pmLeads', width: 64, sorter: true },
      ]
    : []),
  // 特斯拉/MDD：表单线索无笔记级数据源（MCC 报表未返回 leads_success，恒为 0），按客户要求隐藏
  ...(isTesla.value || isMdd.value
    ? []
    : [{ title: '表单线索', dataIndex: 'formLeads', width: 90, sorter: true }]),
]);

const violationColumns = [
  { title: '标题', dataIndex: 'title', ellipsis: true },
  { title: '发布者', dataIndex: 'author', width: 120, ellipsis: true },
  { key: 'keywords', title: '命中关键词', width: 180 },
  { title: '命中位置', dataIndex: 'position', width: 100 },
  { title: '发布时间', dataIndex: 'publishTime', width: 110 },
];

const fmt = (v) => {
  const n = Number(v ?? 0);
  if (n >= 10000) return `${(n / 10000).toFixed(1)}万`;
  return n.toLocaleString();
};

const blocks = computed(() => {
  if (mode.value === 'real' && summaryData.value) {
    const t = summaryData.value.totals;
    const isMddPm = !!summaryData.value.pm_scope_note;
    return [
      { label: '内容数', value: fmt(t.note_cnt) },
      { label: '互动量', value: fmt(t.interaction_sum) },
      { label: '获得关注数', value: fmt(t.follow_sum) },
      { label: '阅读数', value: fmt(t.view_sum) },
      { label: '曝光量', value: fmt(t.exposure_sum) },
      { label: '私信进线数', value: fmt(t.pm_inquiries_sum), tip: isMddPm ? summaryData.value.pm_scope_note : '' },
      { label: '私信开口数', value: fmt(t.pm_openings_sum), tip: isMddPm ? summaryData.value.pm_scope_note : '' },
      // Morgandada 2026-10-23：私信留资→私信线索（=商业+自然，线索分析按查询窗口合计）；其余品牌维持快照
      ...(isMdd.value
        ? [{ label: '私信线索', value: fmt(summaryData.value.clue_total_sum ?? 0), tip: '私信线索=商业线索+自然线索=线索管理→线索分析「新增线索」按查询窗口合计（笔记行级无线索归属，故表格不设列）' }]
        : [{ label: '私信留资数', value: fmt(t.pm_leads_sum), tip: isMddPm ? summaryData.value.pm_scope_note : '' }]),
    ];
  }
  const list = filtered.value;
  const sum = (k) => list.reduce((s, n) => s + Number(n[k] ?? 0), 0);
  // Morgandada(5)：互动量=四项+涨粉（与运营总览、星火互动量一致，2026-10-22 客户拍板）；其他品牌维持赞+评
  const interact = () =>
    isMdd.value
      ? sum('digg') + sum('collect') + sum('comment') + sum('share') + sum('follow')
      : sum('digg') + sum('comment');
  return [
    { label: '内容数', value: fmt(list.length) },
    { label: '互动量', value: fmt(interact()) },
    { label: '获得关注数', value: fmt(sum('follow')) },
    { label: '阅读数', value: fmt(sum('view')) },
    { label: '曝光量', value: fmt(sum('exposure')) },
    { label: '私信进线数', value: fmt(sum('pmIn')) },
    { label: '私信开口数', value: fmt(sum('pmOpen')) },
    ...(isMdd.value ? [] : [{ label: '私信留资数', value: fmt(sum('pmLeads')) }]),
  ];
});

const filtered = computed(() => {
  if (mode.value === 'real') return notes.value;
  return notes.value.filter((n) => {
    if (typeFilter.value !== '全部' && n.type !== typeFilter.value) return false;
    if (modelFilter.value !== '全部车型' && n.model !== modelFilter.value) return false;
    if (keyword.value && !n.title.includes(keyword.value)) return false;
    if (authorKw.value && !n.author.includes(authorKw.value)) return false;
    return true;
  });
});

const paged = computed(() => {
  const start = (page.value - 1) * PAGE_SIZE;
  return filtered.value.slice(start, start + PAGE_SIZE);
});

const tableRows = computed(() => (mode.value === 'real' ? notes.value : paged.value));
const tableTotal = computed(() =>
  mode.value === 'real' ? realTotal.value : filtered.value.length,
);

const calcCes = (n) =>
  Number(n.digg ?? 0) +
  Number(n.collect ?? 0) +
  Number(n.comment ?? 0) * 4 +
  Number(n.share ?? 0) * 4 +
  Number(n.follow ?? 0) * 8;
const dfAllNotes = ref([]);
const cesTop = computed(() => {
  if (!isDf) return [];
  const pool = dfAllNotes.value.length ? dfAllNotes.value : notes.value;
  return pool
    .map((n) => ({ ...n, ces: calcCes(n) }))
    .sort((a, b) => b.ces - a.ces)
    .slice(0, 10);
});
const typeEffEl = ref(null);
const modelPieEl = ref(null);
let typeChart = null;
let pieChart = null;

// ── 词云（内容标题话题 / 用户评论意图）──
const wordcloudEl = ref(null);
const wcSource = ref('title');
const wcMetric = ref('count');
const wcWords = ref([]);
const wcTotalTexts = ref(0);
const wcMode = ref('cloud'); // 'cloud' | 'bar'（echarts-wordcloud 不可用时降级条形榜）
let wcLibReady = false;
const WC_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#6366f1'];

import('echarts-wordcloud')
  .then(() => {
    wcLibReady = true;
    nextTick(renderWordcloud);
  })
  .catch(() => {
    wcLibReady = false;
    wcMode.value = 'bar';
    nextTick(renderWordcloud);
  });

function wcBarPct(w) {
  const vals = wcWords.value.slice(0, 30).map((x) => (wcMetric.value === 'count' ? x.count : x.engagement) || 0);
  const max = Math.max(1, ...vals);
  const v = (wcMetric.value === 'count' ? w.count : w.engagement) || 0;
  return Math.max(4, Math.round((v / max) * 100));
}

async function loadWordcloud() {
  if (mode.value !== 'real') return;
  try {
    const res = await getKoxWordcloud(realParams({ source: wcSource.value }));
    wcWords.value = res.words ?? [];
    wcTotalTexts.value = res.total_texts ?? 0;
    nextTick(renderWordcloud);
  } catch {
    /* 词云加载失败不影响主列表 */
  }
}

const wcChartMap = new Map();
function renderOneWc(el, slot, key, unit) {
  if (!el) return;
  let chart = wcChartMap.get(slot);
  if (!chart) {
    chart = echarts.init(el);
    wcChartMap.set(slot, chart);
  }
  const data = wcWords.value
    .slice(0, 120)
    .map((w) => ({ name: w.word, value: Math.max(1, Math.round(Number(w[key]) || 1)) }));
  chart.setOption({
    tooltip: { formatter: (p) => `${p.name}：${p.value}${unit}` },
    series: [
      {
        type: 'wordCloud',
        // 客户红框标注（2026-10）：词语填满卡片内的扁椭圆区域（宽约 86%、高约 80%）；
        // square 形状=矩形铺满（近似扁椭圆），其他品牌保持 circle
        shape: isTesla.value ? 'square' : 'circle',
        width: '86%',
        height: '80%',
        left: '7%',
        top: '4%',
        sizeRange: [13, 56],
        rotationRange: [0, 0],
        gridSize: 6,
        drawOutOfBound: false,
        layoutAnimation: true,
        textStyle: {
          fontFamily: 'PingFang SC, Microsoft YaHei, sans-serif',
          color: () => WC_COLORS[Math.floor(Math.random() * WC_COLORS.length)],
        },
        emphasis: { textStyle: { shadowBlur: 6, shadowColor: 'rgba(0,0,0,0.25)' } },
        data,
      },
    ],
  });
  chart.off('click');
  chart.on('click', (p) => onWordClick(p.name));
}

function renderWordcloud() {
  if (wcMode.value !== 'cloud' || !wcLibReady) return;
  renderOneWc(wordcloudEl.value, 'single', wcMetric.value, wcMetric.value === 'count' ? '篇' : '互动');
}

function onWordClick(word) {
  keyword.value = word;
  onFilterChange();
}

function renderCharts() {
  if (typeEffEl.value) {
    if (!typeChart) typeChart = echarts.init(typeEffEl.value);
    let types = [];
    let interData = [];
    let leadsData = [];
    if (mode.value === 'real' && summaryData.value) {
      const eff = summaryData.value.type_efficiency ?? [];
      const totalInter = Math.max(1, eff.reduce((s, v) => s + v.inter, 0));
      const totalLeads = Math.max(1, eff.reduce((s, v) => s + v.leads, 0));
      types = eff.map((e) => e.category);
      interData = eff.map((e) => Math.round((e.inter / totalInter) * 100));
      leadsData = eff.map((e) => Math.round((e.leads / totalLeads) * 100));
    } else {
      const byType = new Map();
      for (const n of filtered.value) {
        const cur = byType.get(n.type) ?? { inter: 0, leads: 0 };
        cur.inter += n.digg + n.comment;
        cur.leads += n.formLeads;
        byType.set(n.type, cur);
      }
      const eff = [...byType.entries()];
      const totalInter = Math.max(1, eff.reduce((s, [, v]) => s + v.inter, 0));
      const totalLeads = Math.max(1, eff.reduce((s, [, v]) => s + v.leads, 0));
      types = eff.map(([t]) => t);
      interData = eff.map(([, v]) => Math.round((v.inter / totalInter) * 100));
      leadsData = eff.map(([, v]) => Math.round((v.leads / totalLeads) * 100));
    }
    typeChart.setOption({
      tooltip: { trigger: 'axis', valueFormatter: (v) => `${v}%` },
      legend: { data: ['互动量占比'] },
      grid: { left: 90, right: 30, top: 40, bottom: 40 },
      xAxis: { type: 'value', max: 100, axisLabel: { formatter: '{value}%' } },
      yAxis: { type: 'category', data: types, axisLabel: { width: 84 } },
      series: [
        {
          name: '互动量占比',
          type: 'bar',
          stack: 'x',
          data: interData,
          itemStyle: { color: '#5087ec' },
          barMaxWidth: 14,
        },
      ],
    });
  }
  if (modelPieEl.value) {
    if (!pieChart) pieChart = echarts.init(modelPieEl.value);
    let pieData = [];
    if (mode.value === 'real' && summaryData.value) {
      pieData = (summaryData.value.model_distribution ?? []).map((m) => ({
        name: m.model,
        value: m.cnt,
      }));
    } else {
      const byModel = new Map();
      for (const n of filtered.value) byModel.set(n.model, (byModel.get(n.model) ?? 0) + 1);
      pieData = [...byModel.entries()].map(([name, value]) => ({ name, value }));
    }
    // 环形图（客户批注 2026-10）：多种颜色区分车型、百分比标注在环外侧带引导线、
    // 环心垂直居中（50%）与词云圆心同一水平高度
    const MODEL_PALETTE = ['#3456E6', '#22C55E', '#F59E0B', '#EF4444', '#8B5CF6', '#06B6D4', '#EC4899', '#84CC16', '#F97316', '#14B8A6', '#6366F1', '#D946EF'];
    pieChart.setOption({
      color: MODEL_PALETTE,
      tooltip: { trigger: 'item', formatter: '{b}: {c}篇 ({d}%)' },
      legend: { orient: 'vertical', right: 6, top: 'center', type: 'scroll', icon: 'circle', itemWidth: 10, itemHeight: 10, textStyle: { fontSize: 12 } },
      series: [
        {
          type: 'pie',
          // 客户红框标注：环形图外径约 440px（容器高 460 → 48%），圆心略偏左给右侧图例留位
          radius: ['27%', '48%'],
          center: ['42%', '50%'],
          data: pieData,
          label: {
            show: true,
            formatter: '{d}%',
            fontSize: 11,
            fontWeight: 600,
            color: '#475569',
          },
          labelLine: { show: true, length: 10, length2: 8, lineStyle: { color: '#cbd5e1' } },
          itemStyle: { borderColor: '#fff', borderWidth: 2 },
        },
      ],
    });
  }
}

function regenerate() {
  seed = 42 + days.value;
  const count = days.value === 7 ? 60 : 150;
  const out = [];
  for (let i = 0; i < count; i++) {
    const acc = accounts.value.length
      ? accounts.value[rint(0, accounts.value.length)]
      : null;
    const model = MODELS[rint(0, MODELS.length)];
    const kw = SELLING[rint(0, SELLING.length)];
    const type = TYPES[rint(0, TYPES.length)];
    const tpl = TITLE_TPL[rint(0, TITLE_TPL.length)];
    const body = BODY_TPL[rint(0, BODY_TPL.length)];
    const view = rint(3000, 120000);
    out.push({
      id: i + 1,
      title: tpl(model, kw),
      body: body(model, kw),
      author: acc?.nickname || `演示账号${i + 1}`,
      accountType: acc?.accountType || 'KOS',
      type,
      model,
      keyword: kw,
      cover: `/images/kox-notes/note${rint(1, 6)}.webp`,
      publishTime: dayjs()
        .subtract(rint(0, days.value), 'day')
        .format('YYYY-MM-DD HH:mm'),
      digg: Math.round(view * (rnd() * 0.08 + 0.02)),
      comment: rint(5, 400),
      share: rint(2, 200),
      collect: rint(10, 1500),
      view,
      exposure: view * rint(6, 14),
      formLeads: rnd() > 0.55 ? rint(1, 25) : 0,
      follow: rint(2, 300),
      pmIn: rint(0, 60),
      pmOpen: rint(0, 40),
      pmLeads: rint(0, 18),
    });
  }
  notes.value = out;
  page.value = 1;
  nextTick(renderCharts);
}

function realParams(extra = {}) {
  const custom = appliedDateRange.value?.length === 2;
  return {
    brandId: auth.currentBrandId ?? undefined,
    start: custom ? appliedDateRange.value[0] : dayjs().subtract(days.value - 1, 'day').format('YYYY-MM-DD'),
    end: custom ? appliedDateRange.value[1] : dayjs().format('YYYY-MM-DD'),
    order: order.value === 'ascend' ? 'asc' : 'desc',
    ...(typeFilter.value !== '全部' ? { category: typeFilter.value } : {}),
    ...(modelFilter.value !== '全部车型' ? { modelTag: modelFilter.value } : {}),
    ...(keyword.value ? { keyword: keyword.value } : {}),
    ...(authorKw.value ? { author: authorKw.value } : {}),
    ...(regionFilter.value !== '全部大区' ? { regionName: regionFilter.value } : {}),
    ...(tagFilter.value.length ? { accountTag: tagFilter.value.join(',') } : {}),
    ...extra,
  };
}

function mapRealRow(n) {
  const rawModel = n.model_tag && n.model_tag !== '未提及' ? n.model_tag : '';
  return {
    id: n.id,
    title: n.title,
    body: n.content || '',
    author: n.author_name || '-',
    uid: n.author_uid || '',
    accountType: n.account_type || 'KOS',
    type: n.category || '未分类',
    model: rawModel || (isTesla.value ? '特斯拉' : '未提及'),
    keyword: n.category || '',
    cover: n.cover_url || '',
    noteUrl: n.note_url,
    publishTime: n.publish_time ? dayjs(n.publish_time).format('YYYY-MM-DD HH:mm') : '-',
    digg: n.likes,
    comment: n.comments,
    share: n.shares,
    collect: n.collects,
    view: n.views,
    exposure: n.exposure,
    formLeads: n.form_leads,
    follow: n.follow_count,
    pmIn: n.pm_inquiries,
    pmOpen: n.pm_openings,
    pmLeads: n.pm_leads,
  };
}

async function loadReal({ fetchSummary = true } = {}) {
  loading.value = true;
  try {
    const [listRes, sumRes] = await Promise.all([
      getKoxNotes(
        realParams({ metric: metric.value, page: page.value, page_size: PAGE_SIZE }),
      ),
      fetchSummary ? getKoxNotesSummary(realParams()) : Promise.resolve(null),
    ]);
    realTotal.value = listRes.total ?? 0;
    realFacets.value = {
      categories: listRes.category_facets ?? [],
      models: listRes.model_facets ?? [],
    };
    if (sumRes) summaryData.value = sumRes;
    notes.value = (listRes.list ?? []).map(mapRealRow);
    if (isDf) {
      getKoxNotes({ ...realParams(), page_size: 500 })
        .then((all) => {
          dfAllNotes.value = (all.list ?? []).map(mapRealRow);
        })
        .catch(() => {});
    }
    nextTick(renderCharts);
    nextTick(loadWordcloud);
  } catch {
    message.error('加载笔记数据失败');
  } finally {
    loading.value = false;
  }
}

async function fetchAllRealRows() {
  const all = [];
  let p = 1;
  while (all.length < EXPORT_ROW_CAP) {
    const res = await getKoxNotes(
      realParams({ metric: metric.value, page: p, page_size: 500 }),
    );
    const list = res.list ?? [];
    all.push(...list);
    if (!list.length || all.length >= (res.total ?? 0)) break;
    p += 1;
  }
  return all.slice(0, EXPORT_ROW_CAP);
}

function onDaysChange() {
  dateRange.value = null;
  appliedDateRange.value = null;
  page.value = 1;
  if (mode.value === 'real') loadReal();
  else regenerate();
  loadCompliance();
}

// 自定义日期范围优先于「近7天/近30天」快捷按钮
function onDateRangeChange() {
  /* 草稿态：不触发查询，等「搜索」按钮提交 */
}

function onFilterChange() {
  page.value = 1;
  if (mode.value === 'real') loadReal();
  else nextTick(renderCharts);
}

const SORT_METRIC = { digg: 'likes', comment: 'comments', view: 'views', share: 'shares', collect: 'collects', exposure: 'exposure', formLeads: 'formLeads', pmLeads: 'pmLeads' };

function onTableChange(pag, _filters, sorter) {
  page.value = pag.current ?? 1;
  if (mode.value === 'real') {
    const nextMetric = sorter?.order ? SORT_METRIC[sorter.field] ?? 'views' : 'views';
    const nextOrder = sorter?.order ?? 'descend';
    if (nextMetric !== metric.value || nextOrder !== order.value) page.value = 1;
    metric.value = nextMetric;
    order.value = nextOrder;
    loadReal({ fetchSummary: false });
  }
}

const detailOpen = ref(false);
const detail = ref(null);

function showDetail(row) {
  if (row.noteUrl) {
    window.open(row.noteUrl, '_blank');
    return;
  }
  detail.value = row;
  detailOpen.value = true;
}

// 封面加载失败：MDD/大众回退到中性占位（车图为其他品牌演示兜底，不得出现在这些工作区）
function onCoverError(record) {
  record.cover = isMdd.value || isVw.value ? '' : `/images/kox-notes/note${(record.id % 5) + 1}.webp`;
}

const exporting = ref(false);

async function exportCsv() {
  exporting.value = true;
  try {
    const head = isTesla.value
      ? ['标题', '笔记链接', 'UID', '发布者', '提及车型', '账号类型', '点赞', '评论', '分享', '收藏', '阅读', '曝光', '发布时间']
      : isMdd.value
        ? ['标题', '笔记链接', 'UID', '发布者', '内容类型', '提及车型', '账号类型', '点赞', '评论', '分享', '收藏', '阅读', '曝光', '进线', '开口', '留资', '发布时间']
        : ['标题', '笔记链接', 'UID', '发布者', '内容类型', '提及车型', '账号类型', '点赞', '评论', '分享', '收藏', '阅读', '曝光', '表单线索', '发布时间'];
    let rows;
    if (mode.value === 'real') {
      const raw = await fetchAllRealRows();
      rows = raw.map((n) =>
        isTesla.value
          ? [
              n.title,
              n.note_url ?? '',
              n.author_uid ?? '',
              n.author_name,
              n.model_tag && n.model_tag !== '未提及' ? n.model_tag : '特斯拉',
              n.account_type ?? '',
              n.likes,
              n.comments,
              n.shares,
              n.collects,
              n.views,
              n.exposure,
              n.publish_time ? dayjs(n.publish_time).format('YYYY-MM-DD HH:mm') : '',
            ]
          : [
              n.title,
              n.note_url ?? '',
              n.author_uid ?? '',
              n.author_name,
              n.category ?? '',
              n.model_tag ?? '',
              n.account_type ?? '',
              n.likes,
              n.comments,
              n.shares,
              n.collects,
              n.views,
              n.exposure,
              ...(isMdd.value ? [n.pm_inquiries, n.pm_openings, n.pm_leads] : [n.form_leads]),
              n.publish_time ? dayjs(n.publish_time).format('YYYY-MM-DD HH:mm') : '',
            ],
      );
    } else {
      rows = filtered.value.map((n) =>
        isTesla.value
          ? [n.title, n.noteUrl || '', n.uid || '', n.author, n.model, n.accountType, n.digg, n.comment, n.share, n.collect, n.view, n.exposure, n.publishTime]
          : [n.title, n.noteUrl || '', n.uid || '', n.author, n.type, n.model, n.accountType, n.digg, n.comment, n.share, n.collect, n.view, n.exposure, ...(isMdd.value ? [n.pmIn, n.pmOpen, n.pmLeads] : [n.formLeads]), n.publishTime],
      );
    }
    const csv = [head, ...rows]
      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `内容排行_${dayjs().format('YYYYMMDD')}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    message.success('导出成功');
  } catch {
    message.error('导出失败，请稍后重试');
  } finally {
    exporting.value = false;
  }
}

const violationKw = ref('');
const scopeTitle = ref(true);
const scopeBody = ref(true);
const detecting = ref(false);
const detected = ref(false);
const detectError = ref('');
const detection = ref({ total: 0, bad: 0, good: 0, rate: 0, rows: [] });

async function detect() {
  const kws = violationKw.value.split('/').map((s) => s.trim()).filter(Boolean);
  if (!kws.length) {
    detectError.value = '请输入违规关键词后点击「开始检测」';
    detected.value = false;
    return;
  }
  if (!scopeTitle.value && !scopeBody.value) {
    detectError.value = '请至少选择一个检测范围';
    detected.value = false;
    return;
  }
  detectError.value = '';
  detecting.value = true;

  const run = (pool) => {
    const rows = [];
    for (const n of pool) {
      const hits = [];
      const positions = [];
      if (scopeTitle.value) {
        const hit = kws.filter((k) => n.title.includes(k));
        if (hit.length) {
          hits.push(...hit);
          positions.push('标题');
        }
      }
      if (scopeBody.value) {
        const hit = kws.filter((k) => n.body.includes(k));
        if (hit.length) {
          hits.push(...hit);
          positions.push('正文');
        }
      }
      if (hits.length) {
        rows.push({
          id: n.id,
          title: n.title,
          author: n.author,
          keywords: [...new Set(hits)],
          position: [...new Set(positions)].join('+'),
          publishTime: n.publishTime,
        });
      }
    }
    const total = pool.length;
    detection.value = {
      total,
      bad: rows.length,
      good: total - rows.length,
      rate: total ? ((rows.length / total) * 100).toFixed(1) : '0.0',
      rows,
    };
    detected.value = true;
    detecting.value = false;
  };

  if (mode.value === 'real') {
    try {
      const raw = await fetchAllRealRows();
      run(raw.map(mapRealRow));
    } catch {
      message.error('检测失败，请稍后重试');
      detecting.value = false;
    }
  } else {
    setTimeout(() => run(filtered.value), 600);
  }
}

async function loadAccounts() {
  try {
    const res = await getKoxAccounts({
      brandId: auth.currentBrandId ?? undefined,
      page_size: 200,
    });
    accounts.value = res.list ?? [];
  } catch {
    accounts.value = [];
  }
}

function onResize() {
  typeChart?.resize();
  pieChart?.resize();
  for (const c of wcChartMap.values()) c.resize();
}

async function loadCompliance() {
  if (!isMdd.value) return;
  complianceLoading.value = true;
  try {
    const params = {};
    if (days.value === 7 || days.value === 30) {
      params.start = dayjs().subtract(days.value - 1, 'day').format('YYYY-MM-DD');
      params.end = dayjs().format('YYYY-MM-DD');
    }
    if (complianceState.value !== 'all') params.state = complianceState.value;
    complianceData.value = await getMddNoteCompliance(params);
  } catch {
    /* 合规检测加载失败不影响主列表 */
  } finally {
    complianceLoading.value = false;
  }
}

onMounted(async () => {
  const qAuthor = route.query?.author;
  if (qAuthor) authorKw.value = String(qAuthor);
  loadRegionFacets();
  loadCompliance();
  loading.value = true;
  try {
    const probe = await getKoxNotes(
      realParams({ metric: 'views', page: 1, page_size: PAGE_SIZE }),
    );
    if ((probe.total ?? 0) > 0) {
      mode.value = 'real';
      realTotal.value = probe.total ?? 0;
      realFacets.value = {
        categories: probe.category_facets ?? [],
        models: probe.model_facets ?? [],
      };
      notes.value = (probe.list ?? []).map(mapRealRow);
      summaryData.value = await getKoxNotesSummary(realParams());
      nextTick(renderCharts);
      nextTick(loadWordcloud);
    } else if (isVw.value) {
      mode.value = 'real';
    } else {
      mode.value = 'demo';
      await loadAccounts();
      regenerate();
    }
  } catch {
    if (isVw.value) {
      mode.value = 'real';
    } else {
      mode.value = 'demo';
      await loadAccounts();
      regenerate();
    }
  } finally {
    loading.value = false;
    window.addEventListener('resize', onResize);
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize);
  typeChart?.dispose();
  pieChart?.dispose();
  for (const c of wcChartMap.values()) c.dispose();
  wcChartMap.clear();
});
</script>

<style scoped>
.compliance-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 12px;
  margin-bottom: 12px;
}

.violation-words {
  color: #dc2626;
  font-size: 12px;
}

.overview-blocks {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 12px;
}

.block-card {
  width: 100%;
  height: 100px;
  min-width: 140px;
  background: linear-gradient(135deg, #f0f8ff, #fff);
  border-radius: 8px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
}

.block-content {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  height: 100%;
  padding: 6px 8px;
}

.block-value {
  font-size: 20px;
  font-weight: 700;
  color: #1e293b;
  line-height: 1.2;
  margin-bottom: 8px;
  font-variant-numeric: tabular-nums;
}

.block-label {
  font-size: 13px;
  color: #666;
  text-align: center;
  line-height: 1.2;
  margin-top: auto;
}

.note-analysis-row {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12px;
}

.note-analysis-card-left {
  width: 100%;
}

.type-efficiency-chart {
  width: 100%;
  height: 480px;
  margin-top: 8px;
}

.ces-top-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px 32px;
  padding: 4px 2px;
}

.ces-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 8px;
}

.ces-item:nth-child(4n + 2),
.ces-item:nth-child(4n + 3) {
  background: #f8fafc;
}

.ces-rank {
  width: 20px;
  height: 20px;
  border-radius: 5px;
  background: #94a3b8;
  color: #fff;
  font-size: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.ces-rank.top1 {
  background: #dc2626;
}

.ces-rank.top2 {
  background: #ea580c;
}

.ces-rank.top3 {
  background: #d97706;
}

.ces-thumb {
  width: 42px;
  height: 56px;
  border-radius: 6px;
  overflow: hidden;
  background: #f1f5f9;
  flex-shrink: 0;
}

.ces-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.ces-thumb-ph {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 15px;
  color: #cbd5e1;
  font-weight: 700;
}

.ces-main {
  flex: 1;
  min-width: 0;
}

.ces-title {
  font-size: 13px;
  font-weight: 600;
  color: #1e293b;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ces-meta {
  font-size: 12px;
  color: #94a3b8;
  margin-top: 2px;
}

.ces-badge {
  font-size: 11px;
  color: #3456e6;
  background: #eef2ff;
  border-radius: 8px;
  padding: 1px 8px;
  flex-shrink: 0;
}

.ces-value {
  width: 34px;
  text-align: right;
  font-weight: 700;
  color: #3456e6;
  font-variant-numeric: tabular-nums;
}

.mention-model-card {
  display: flex;
  flex-direction: column;
}
.mention-model-card .ant-card-body {
  flex: 1;
  display: flex;
  flex-direction: column;
}
/* 图表容器与词云图等高（460px）且底部锚定：两卡等高 + 图表等高 → 圆心必处同一水平线 */
.mention-model-chart {
  width: 100%;
  height: 460px;
  margin-top: auto;
}

.summary-row {
  display: flex;
  align-items: center;
  margin: 10px 0;
}

.summary-row .left {
  display: flex;
  align-items: center;
  gap: 8px;
}

.summary-row .right {
  display: flex;
  align-items: center;
  margin-left: auto;
}

.bar {
  width: 4px;
  height: 14px;
  background: #2563eb;
  border-radius: 2px;
}

.list-title {
  font-size: 16px;
  font-weight: 600;
  color: #1e293b;
}

.note-title-cell {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 4px 0;
}

.note-cover-img {
  width: 45px;
  height: 60px;
  object-fit: cover;
  border-radius: 4px;
  flex-shrink: 0;
  background: #f1f5f9;
}

.note-cover-ph {
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 600;
  color: #94a3b8;
  background: linear-gradient(160deg, #eef2ff, #f8fafc);
  width: 45px;
  height: 60px;
  flex-shrink: 0;
  border-radius: 4px;
  writing-mode: vertical-rl;
  letter-spacing: 3px;
}

.note-title-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.title-link {
  color: #1e293b;
  font-weight: 700;
  text-decoration: none;
  cursor: pointer;
}

.title-link:hover {
  color: #2563eb;
  text-decoration: underline;
}

.violation-keyword-section {
  margin-bottom: 16px;
}

.violation-scope-row {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.violation-keyword-label {
  color: #475569;
  font-size: 13px;
  white-space: nowrap;
  font-weight: 600;
}

.violation-summary {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
  margin: 16px 0;
}

.violation-stat-card {
  background: linear-gradient(135deg, #f8fafc, #fff);
  border-radius: 8px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
  padding: 16px;
  text-align: center;
}

.violation-stat-value {
  font-size: 24px;
  font-weight: 700;
  color: #1e293b;
  line-height: 1.2;
}

.violation-stat-label {
  font-size: 13px;
  color: #64748b;
  margin-top: 6px;
}

.violation-sub-title {
  font-size: 14px;
  font-weight: 600;
  color: #1e293b;
  margin-bottom: 12px;
  margin-top: 16px;
}

.violation-sub-count {
  font-size: 12px;
  font-weight: 400;
  color: #64748b;
  margin-left: 8px;
}

.violation-tag {
  display: inline-block;
  background: #fef2f2;
  color: #e15759;
  border: 1px solid #fecaca;
  border-radius: 4px;
  padding: 1px 6px;
  font-size: 12px;
  margin: 2px 4px 2px 0;
}

.detail-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.detail-cover {
  width: 100%;
  max-height: 280px;
  object-fit: cover;
  border-radius: 8px;
}

.detail-text {
  font-size: 14px;
  line-height: 1.8;
  color: #334155;
  margin: 0;
}

.detail-meta {
  text-align: right;
}

.muted {
  color: var(--color-text-secondary);
}

.mini {
  font-size: 12px;
}

@media (max-width: 1200px) {
  .note-analysis-row {
    grid-template-columns: 1fr;
  }
}

/* 词云 + 提及车型 同行等宽等高（客户 2026-10 红框：两卡宽度约相等、卡片缩小）；单卡存在时自动占满整行 */
.wc-model-row {
  display: flex;
  gap: 12px;
  margin-bottom: 12px;
  align-items: stretch;
}
.wc-model-row > .ant-card {
  flex: 1 1 0;
  min-width: 0;
}
/* marketineok(1) 演示排版（客户批注 2026-10-29「三个板块挤」）：柱状图整行，词云+环形第二行并排。
   仅 brand 1 生效，其他工作区保持三卡一行 */
.wc-model-row.brand1-layout {
  flex-wrap: wrap;
}
.wc-model-row.brand1-layout .type-eff-card {
  flex: 1 1 100%;
}
.wc-model-row.brand1-layout .wordcloud-card,
.wc-model-row.brand1-layout .mention-model-card {
  flex: 1 1 calc(50% - 6px);
}
/* brand1：环形图与词云图等高（560px），填满卡片消除底部留白（客户批注 2026-10-29） */
.wc-model-row.brand1-layout .mention-model-chart {
  height: 560px;
  margin-top: 0;
}
@media (max-width: 1100px) {
  .wc-model-row {
    flex-direction: column;
  }
}

.wordcloud-card {
  margin-bottom: 0;
}
.wordcloud-card .card-header {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.wordcloud-card .ant-card-body {
  display: flex;
  flex-direction: column;
}
.wordcloud-chart {
  height: 560px;
}
/* 特斯拉：卡片缩小（客户红框 2026-10）——图表容器 460px、底部锚定，词云与车型图等高 → 圆心同水平线 */
.wordcloud-chart.tall {
  height: 460px;
  margin-top: auto;
}
.wc-tabs {
  margin-left: 12px;
}
.wc-fallback {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.wc-bar-row {
  display: flex;
  align-items: center;
  gap: 10px;
  cursor: pointer;
}
.wc-bar-row:hover .wc-word {
  color: #3b82f6;
}
.wc-word {
  width: 120px;
  text-align: right;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
}
.wc-bar-track {
  flex: 1;
  height: 14px;
  background: #eef2f7;
  border-radius: 7px;
  overflow: hidden;
}
.wc-bar {
  height: 100%;
  background: linear-gradient(90deg, #8cc8ff, #5087ec);
  border-radius: 7px;
}
.wc-val {
  width: 70px;
  font-size: 12px;
  color: #666;
}
</style>

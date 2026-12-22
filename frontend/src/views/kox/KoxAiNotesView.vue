<template>
  <PageWrapper title="AI笔记分析">
    <template #extra>
      <a-radio-group v-model:value="quick" size="small" @change="onQuickChange">
        <a-radio-button value="7">近7天</a-radio-button>
        <a-radio-button value="30">近30天</a-radio-button>
        <a-radio-button value="all">全部</a-radio-button>
      </a-radio-group>
      <a-range-picker
        v-model:value="dateRange"
        size="small"
        style="width: 230px"
        allow-clear
        value-format="YYYY-MM-DD"
        :placeholder="['开始日期', '结束日期']"
        @change="onDateChange"
      />
      <a-button size="small" type="primary" :loading="loading" @click="reload">搜索</a-button>
      <a-select
        v-model:value="topicFilter"
        size="small"
        style="width: 150px"
        allow-clear
        placeholder="话题分类"
        :options="topicOptions"
      />
      <a-button size="small" :loading="syncing" @click="onSync">同步推送记录</a-button>
    </template>

    <a-spin :spinning="loading">
      <a-alert
        v-if="syncError"
        type="warning"
        show-icon
        style="margin-bottom: 16px"
        :message="`最近一次同步失败：${syncError}`"
      />

      <!-- 汇总卡：投喂 → 发布 漏斗 -->
      <div class="stat-row">
        <div class="stat-card">
          <div class="stat-num">{{ fmt(s.pushedTotal) }}</div>
          <div class="stat-label">推送素材</div>
        </div>
        <div class="stat-card good">
          <div class="stat-num">{{ fmt(s.publishedCount) }}</div>
          <div class="stat-label">已发布</div>
        </div>
        <div class="stat-card warn">
          <div class="stat-num">{{ fmt(s.unpublishedCount) }}</div>
          <div class="stat-label">未发布</div>
        </div>
        <div class="stat-card">
          <div class="stat-num">{{ avg(s.totals.exposure) }}</div>
          <div class="stat-label">篇均曝光</div>
        </div>
        <div class="stat-card">
          <div class="stat-num">{{ avg(s.totals.views) }}</div>
          <div class="stat-label">篇均阅读</div>
        </div>
        <div class="stat-card">
          <div class="stat-num">{{ avg(interactionTotal) }}</div>
          <div class="stat-label">篇均互动</div>
        </div>
      </div>

      <!-- 互动分解：分项有值（MCC 时代老笔记）展示分项；无分项来源时展示互动总量（专业号口径） -->
      <div class="mini-row">
        <template v-if="s.totals.likes || s.totals.comments || s.totals.shares || s.totals.collects">
          <span>点赞 {{ fmt(s.totals.likes) }}</span>
          <span>评论 {{ fmt(s.totals.comments) }}</span>
          <span>分享 {{ fmt(s.totals.shares) }}</span>
          <span>收藏 {{ fmt(s.totals.collects) }}</span>
        </template>
        <span v-else>互动 {{ fmt(interactionTotal) }}</span>
        <span>关注 {{ fmt(s.totals.follow) }}</span>
        <span v-if="s.lastSyncAt" class="sync-time">最近同步 {{ fmtTime(s.lastSyncAt) }}</span>
      </div>

      <!-- 全量指标视图：全部已发布笔记的累计总量（口径同内容与人群总结，不受下方筛选影响） -->
      <div class="stat-row totals-row">
        <div class="stat-card total">
          <div class="stat-num">{{ fmt(s.totals.exposure) }}</div>
          <div class="stat-label">全量曝光</div>
        </div>
        <div class="stat-card total">
          <div class="stat-num">{{ fmt(s.totals.views) }}</div>
          <div class="stat-label">全量阅读</div>
        </div>
        <div class="stat-card total">
          <div class="stat-num">{{ fmt(interactionTotal) }}</div>
          <div class="stat-label">全量互动</div>
        </div>
        <div class="stat-card total">
          <div class="stat-num">{{ ctr }}%</div>
          <div class="stat-label">CTR</div>
        </div>
      </div>

      <!-- 种草 / 转化拆解：按 AI 生产侧目标口径分组（选题底表 noteGoal），全量概览不受下方筛选影响 -->
      <div class="section-title insight-title">种草 / 转化拆解</div>
      <div class="insight-grid">
        <div v-for="g in goalPanels" :key="g.key" class="insight-panel">
          <div class="insight-head">
            {{ g.goal }}
            <a-button
              size="small"
              type="primary"
              style="margin-left: auto"
              :loading="goalAnalyzing[g.key]"
              :disabled="!gs[g.key]?.notes"
              @click="runGoalAnalysis(g)"
              >{{ goalData[g.key] ? '重新生成' : '生成分析' }}</a-button
            >
          </div>
          <div v-if="gs[g.key]?.notes" class="top-contrast goal-line">
            {{ gs[g.key].notes }} 篇 · 曝光 {{ fmt(gs[g.key].exposure) }} · 阅读 {{ fmt(gs[g.key].reads) }} · 互动
            {{ fmt(gs[g.key].interacts) }} · 篇均阅读 {{ fmt(gs[g.key].avgReads) }}
          </div>
          <a-table
            size="small"
            :data-source="gb[g.key] ?? []"
            :columns="breakdownColumns"
            :pagination="false"
            row-key="name"
          />
          <div v-if="goalData[g.key]" class="analysis-paper" style="margin-top: 12px">
            <div class="top-contrast" style="margin-bottom: 8px">
              Top10 篇均：曝光 {{ fmt(goalData[g.key].contrast.top.exposure) }} · 阅读
              {{ fmt(goalData[g.key].contrast.top.views) }} · 互动 {{ fmt(goalData[g.key].contrast.top.engage) }}
              <span class="sync-time" style="margin-left: auto">生成于 {{ fmtTime(goalData[g.key].generatedAt) }}</span>
            </div>
            <a-table
              size="small"
              class="top-table goal-sample"
              :data-source="goalData[g.key].topNotes"
              :columns="goalColumns"
              :pagination="false"
              row-key="noteId"
            >
              <template #bodyCell="{ column, record, index }">
                <template v-if="column.key === 'rank'">{{ index + 1 }}</template>
                <template v-else-if="column.key === 'title'">
                  <a
                    class="item-title link"
                    :href="`https://www.xiaohongshu.com/explore/${record.noteId}`"
                    target="_blank"
                    rel="noreferrer"
                    :title="record.title"
                    >{{ record.title }}</a
                  >
                </template>
                <template v-else-if="column.key === 'action'">
                  <a-button size="small" @click.stop="openAnalysis(record)">分析</a-button>
                </template>
              </template>
            </a-table>
            <div v-for="d in noteDimList" :key="d.key" class="pa-block" style="margin-top: 10px">
              <div class="pa-label">{{ d.label }}</div>
              <div class="pa-text" v-html="fmtDim(goalData[g.key].dims?.[d.key])"></div>
            </div>
          </div>
          <p v-else-if="!goalAnalyzing[g.key]" class="insight-text" style="margin: 6px 0 0">
            点击「生成分析」提炼写作公式（约 1~3 分钟）
          </p>
        </div>
      </div>

      <!-- 优质笔记分析：曝光+阅读+互动综合分 Top10 的共性拆解（AI 拆解随当前日期区间/话题筛选） -->
      <div class="section-title insight-title">
        优质笔记分析
        <span class="muted">综合分 Top10</span>
      </div>
      <div class="insight-panel top-panel">
        <div class="insight-head">
          优质笔记共性拆解
          <a-button
            size="small"
            type="primary"
            style="margin-left: auto"
            :loading="topAnalyzing"
            @click="runTopAnalysis()"
            >{{ topData ? '重新生成' : '生成分析' }}</a-button
          >
        </div>
        <template v-if="topData">
          <div class="top-contrast">
            Top10 篇均：曝光 {{ fmt(topData.contrast.top.exposure) }} · 阅读 {{ fmt(topData.contrast.top.views) }} · 互动
            {{ fmt(topData.contrast.top.engage) }}
            <span class="sync-time" style="margin-left: auto">生成于 {{ fmtTime(topData.generatedAt) }}</span>
          </div>
          <a-table
            size="small"
            class="top-table"
            :data-source="topData.topNotes"
            :columns="topColumns"
            :pagination="false"
            row-key="noteId"
          >
            <template #bodyCell="{ column, record, index }">
              <template v-if="column.key === 'rank'">{{ index + 1 }}</template>
              <template v-else-if="column.key === 'title'">
                <a
                  class="item-title link"
                  :href="`https://www.xiaohongshu.com/explore/${record.noteId}`"
                  target="_blank"
                  rel="noreferrer"
                  :title="record.title"
                  >{{ record.title }}</a
                >
              </template>
              <template v-else-if="column.key === 'action'">
                <a-button size="small" @click.stop="openAnalysis(record)">分析</a-button>
              </template>
            </template>
          </a-table>
          <div class="analysis-paper" style="margin-top: 12px">
            <div v-for="d in topDimList" :key="d.key" class="pa-block">
              <div class="pa-label">{{ d.label }}</div>
              <div class="pa-text" v-html="fmtDim(topData.dims?.[d.key])"></div>
            </div>
          </div>
        </template>
        <p v-else-if="!topAnalyzing" class="insight-text" style="margin: 6px 0 0">
          点击「生成分析」提炼共性写作公式（约 1~3 分钟）
        </p>
      </div>

      <!-- 账号清单：点击筛选下方笔记 -->
      <div class="section-title">
        账号清单
        <span class="muted">{{ visibleAccounts.length }} / {{ data.accounts.length }}</span>
        <a-input
          v-model:value="acctSearch"
          size="small"
          allow-clear
          placeholder="搜索账号昵称"
          style="width: 150px; margin-left: 12px"
        />
        <a-select
          v-model:value="acctRegion"
          size="small"
          allow-clear
          placeholder="全部大区"
          style="width: 120px; margin-left: 8px"
          :options="regionOptions"
        />
        <a-tag
          v-if="accountFilter"
          closable
          color="blue"
          style="margin-left: 8px"
          @close="accountFilter = ''"
        >
          {{ accountFilter }}
        </a-tag>
      </div>
      <!-- 账号清单 list：点击行筛选下方笔记 -->
      <a-table
        class="account-list"
        size="small"
        :data-source="visibleAccounts"
        :columns="accountColumns"
        :pagination="{ pageSize: 20, showTotal: (t) => `共 ${t} 个账号` }"
        :row-key="(r) => r.uid || r.name"
        :custom-row="
          (r) => ({
            onClick: () => {
              accountFilter = accountFilter === r.name ? '' : r.name;
            },
          })
        "
        :row-class-name="(r) => (accountFilter === r.name ? 'acct-row-active' : '')"
      >
        <template #bodyCell="{ column, record, index }">
          <template v-if="column.key === 'name'">
            <div class="acct-cell">
              <img
                v-if="record.latestNote?.coverUrl"
                class="acct-cover"
                :src="record.latestNote.coverUrl"
                loading="lazy"
                referrerpolicy="no-referrer"
                :title="record.latestNote?.title || record.name"
                @error="record.latestNote.coverUrl = null"
              />
              <span v-else class="avatar sm" :class="`c${index % 6}`">{{ (record.name || '?').slice(0, 1) }}</span>
              <span class="acct-name" :title="record.name">{{ record.name }}</span>
            </div>
          </template>
          <template v-else-if="column.key === 'accountType'">
            <a-tag v-if="record.accountType" :color="typeColor(record.accountType)">{{ record.accountType }}</a-tag>
            <span v-else class="muted">-</span>
          </template>
        </template>
        <!-- 展开明细：该 KOS 的全部推送素材（标题/推送时间/素材状态） -->
        <template #expandedRowRender="{ record }">
          <div class="acct-items" @click.stop>
            <div v-for="(it, idx) in record.items" :key="idx" class="acct-item">
              <span class="item-idx">{{ idx + 1 }}</span>
              <a
                v-if="it.noteUrl"
                class="item-title link"
                :href="it.noteUrl"
                target="_blank"
                rel="noreferrer"
                :title="it.title || '(无标题)'"
                >{{ it.title || '(无标题)' }}</a
              >
              <span v-else class="item-title" :title="it.title || '(无标题)'">{{ it.title || '(无标题)' }}</span>
              <span class="item-time">{{ fmtTime(it.pushTime) }}</span>
              <a-tag class="item-status" :color="it.isDead ? 'red' : statusColor(it.status)">
                {{ it.isDead ? '已删除' : it.statusName }}
              </a-tag>
            </div>
            <div v-if="!record.items?.length" class="muted" style="padding: 4px 0">该账号暂无推送素材</div>
          </div>
        </template>
        <template #emptyText>
          <a-empty description="暂无账号数据" :image-style="{ height: '40px' }" />
        </template>
      </a-table>

      <!-- 笔记内容 -->
      <div class="section-title">
        笔记内容
        <a-radio-group v-model:value="noteTab" size="small" style="margin-left: 12px">
          <a-radio-button value="published">已发布</a-radio-button>
          <a-radio-button value="unpublished">未发布</a-radio-button>
        </a-radio-group>
        <a-select
          v-model:value="noteSort"
          size="small"
          style="width: 130px; margin-left: 8px"
          :options="sortOptions"
        />
        <a-button size="small" style="margin-left: 8px" @click="onExport">下载</a-button>
      </div>

      <div v-if="noteTab === 'published'" class="wall">
        <div v-for="n in filteredNotes" :key="n.materialId" class="card" :class="{ dead: n.isDead }" @click="openNote(n)">
          <div class="cover">
            <img v-if="n.coverUrl" :src="n.coverUrl" loading="lazy" referrerpolicy="no-referrer" />
            <div v-else class="cover-ph">📝</div>
            <span class="ai-tag">AI笔记</span>
            <span v-if="n.isDead" class="dead-tag">已删除</span>
            <button v-if="!n.isDead && n.noteId" class="analyze-btn" :disabled="analyzing && analysis?.noteId === n.noteId" @click.stop="openAnalysis(n)">
              {{ analyzing && analysis?.noteId === n.noteId ? '分析中…' : '✨ AI 分析' }}
            </button>
          </div>
          <div class="title" :title="n.title">{{ n.title || '(无标题)' }}</div>
          <div class="author">
            @{{ n.kosUserName || '未知账号' }}
            <span class="pub-time">{{ fmtDate(n.publishTime) }}</span>
          </div>
          <div v-if="n.metrics" class="metrics">
            <template v-if="n.metrics.likes || n.metrics.comments || n.metrics.collects || n.metrics.shares">
              <span>♡ {{ fmt(n.metrics.likes) }}</span>
              <span>💬 {{ fmt(n.metrics.comments) }}</span>
              <span>⭐ {{ fmt(n.metrics.collects) }}</span>
              <span>🔗 {{ fmt(n.metrics.shares) }}</span>
            </template>
            <span v-else-if="n.metrics.engage">💬 互动 {{ fmt(n.metrics.engage) }}</span>
          </div>
          <div class="foot" v-if="n.metrics">
            曝光 {{ fmt(n.metrics.exposure) }} · 阅读 {{ fmt(n.metrics.views) }}<template v-if="n.metrics.follow"> · 关注 {{ fmt(n.metrics.follow) }}</template>
          </div>
          <div class="foot nomatch" v-else-if="n.isDead">已删除 · KOS 删帖且未找到重发版</div>
          <div class="foot nomatch" v-else>已发布 · 表现数据回填中</div>
        </div>
        <a-empty v-if="!filteredNotes.length && !loading" description="暂无已发布笔记" :image-style="{ height: '40px' }" style="grid-column: 1 / -1" />
      </div>

      <a-table
        v-else
        size="small"
        :data-source="filteredUnpublished"
        :columns="unpublishedColumns"
        :pagination="{ pageSize: 20, showTotal: (t) => `共 ${t} 条` }"
        row-key="materialId"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'statusName'">
            <a-tag :color="statusColor(record.pushStatus)">{{ record.statusName }}</a-tag>
          </template>
        </template>
      </a-table>
    </a-spin>

    <!-- 单篇四维拆解抽屉：标题/内容/文末引导/配图（仿拆解模板样式：米色纸面+黄底高亮公式） -->
    <a-drawer v-model:open="drawerOpen" width="540" placement="right" :title="analysis?.title || '笔记分析'">
      <a-spin :spinning="analyzing" tip="正在抓取笔记正文与封面并拆解…">
        <div v-if="analysis" class="analysis-paper">
          <div class="pa-head">
            <img v-if="analysis.coverUrl" class="pa-cover" :src="analysis.coverUrl" referrerpolicy="no-referrer" />
            <div v-else class="pa-cover ph">📝</div>
            <div class="pa-meta">
              <div class="pa-title">{{ analysis.title || '(无标题)' }}</div>
              <div class="pa-sub">
                曝光 {{ fmt(analysis.metrics?.exposure) }} · 阅读 {{ fmt(analysis.metrics?.views) }} · 互动
                {{ fmt(analysis.metrics?.engage) }}
              </div>
              <a
                class="pa-link"
                :href="`https://www.xiaohongshu.com/explore/${analysis.noteId}`"
                target="_blank"
                rel="noreferrer"
                >查看笔记原文 ↗</a
              >
            </div>
          </div>
          <a-alert
            v-if="!analysis.contentFetched"
            type="warning"
            show-icon
            message="正文抓取失败：内容/文末引导维度基于标题与封面拆解，可稍后点「重新分析」重试"
            style="margin-bottom: 10px"
          />
          <div v-for="d in noteDimList" :key="d.key" class="pa-block">
            <div class="pa-label">{{ d.label }}</div>
            <div class="pa-text" v-html="fmtDim(analysis.dims?.[d.key])"></div>
          </div>
          <div v-if="analysis.content || analysis.tags?.length" class="pa-block">
            <div class="pa-label">笔记原文</div>
            <div class="pa-raw">{{ analysis.content }}<template v-if="analysis.tags?.length"> {{ analysis.tags.map((t) => `#${t}`).join(' ') }}</template></div>
          </div>
          <div class="pa-foot">
            <span class="sync-time">生成于 {{ fmtTime(analysis.generatedAt) }}</span>
            <a-button size="small" :loading="analyzing" @click="openAnalysis({ noteId: analysis.noteId, title: analysis.title }, true)">重新分析</a-button>
          </div>
        </div>
        <a-empty v-else-if="!analyzing" description="点击笔记卡片上的「AI 分析」生成拆解" :image-style="{ height: '40px' }" />
      </a-spin>
    </a-drawer>
  </PageWrapper>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { message } from 'ant-design-vue';
import dayjs from 'dayjs';
import PageWrapper from '../../components/PageWrapper.vue';
import { exportExcel } from '../../utils/excel';
import { getAiPushOverview, triggerAiPushSync, analyzeAiPushNote, analyzeAiPushTop, analyzeAiPushGoal } from '../../api/kox';
import { useAuthStore } from '../../stores/auth';

const auth = useAuthStore();
const quick = ref('30');
const loading = ref(false);
const syncing = ref(false);
const syncError = ref('');
const accountFilter = ref('');
const topicFilter = ref(undefined);
const noteTab = ref('published');
const dateRange = ref(null); // [start, end] YYYY-MM-DD（选定后覆盖快捷区间）
const acctSearch = ref('');
const acctRegion = ref(undefined);
const noteSort = ref('default');
const sortOptions = [
  { label: '默认排序', value: 'default' },
  { label: '曝光降序', value: 'exposure' },
  { label: '阅读降序', value: 'reads' },
  { label: '互动降序', value: 'interact' },
];
const data = ref({
  summary: emptySummary(),
  accounts: [],
  notes: [],
  unpublishedList: [],
  topics: [],
  configured: false,
  goalSummary: { seeding: null, conversion: null, unclassified: 0 },
  goalInsight: { seeding: '', conversion: '' },
  goalBreakdowns: { seeding: [], conversion: [] },
});

// 种草/转化板块（seeding=种草 conversion=转化），gs/gi/gb = 各目标汇总/解读/选题分布表
const goalPanels = [
  { key: 'seeding', goal: '种草' },
  { key: 'conversion', goal: '转化' },
];
const gs = computed(() => ({ seeding: null, conversion: null, unclassified: 0, ...data.value.goalSummary }));
const gb = computed(() => ({ seeding: [], conversion: [], ...data.value.goalBreakdowns }));

function emptySummary() {
  return {
    pushedTotal: 0,
    publishedCount: 0,
    unpublishedCount: 0,
    aigcCount: 0,
    statusDist: [],
    lastSyncAt: null,
    totals: { exposure: 0, views: 0, likes: 0, comments: 0, shares: 0, collects: 0, follow: 0 },
  };
}

const s = computed(() => ({ ...emptySummary(), ...data.value.summary }));
// 互动总量口径：后端 totals.engage（优先专业号互动总量，无值回退赞+评+享+藏），加关注仅当无 engage 来源时
const interactionTotal = computed(() =>
  s.value.totals.engage ?? s.value.totals.likes + s.value.totals.comments + s.value.totals.shares + s.value.totals.collects + s.value.totals.follow,
);
// CTR = 阅读 ÷ 曝光（全量已发布口径）
const ctr = computed(() => {
  const exp = s.value.totals.exposure;
  if (!exp) return '0';
  const v = (s.value.totals.views / exp) * 100;
  return v >= 10 ? v.toFixed(1) : v.toFixed(2);
});
const filteredNotes = computed(() => {
  let l = data.value.notes;
  if (accountFilter.value) l = l.filter((n) => n.kosUserName?.includes(accountFilter.value));
  if (topicFilter.value) l = l.filter((n) => (n.topicTags ?? []).includes(topicFilter.value));
  // 排序：默认按发布时间倒序；曝光/阅读/互动降序（互动优先用专业号总量 engage，无值回退赞+评+享+藏+关注）
  const interact = (m) => (m ? (m.engage ?? m.likes + m.comments + m.shares + m.collects + m.follow) : 0);
  const key = { exposure: (n) => n.metrics?.exposure ?? 0, reads: (n) => n.metrics?.views ?? 0, interact: (n) => interact(n.metrics) }[noteSort.value];
  return key ? [...l].sort((a, b) => key(b) - key(a)) : l;
});
const filteredUnpublished = computed(() => {
  let l = data.value.unpublishedList;
  if (accountFilter.value) l = l.filter((n) => n.kosUserName?.includes(accountFilter.value));
  if (topicFilter.value) l = l.filter((n) => (n.topicTags ?? []).includes(topicFilter.value));
  return l;
});
const topicOptions = computed(() =>
  (data.value.topics ?? []).map((t) => ({ label: `${t.name} (${t.count})`, value: t.name })),
);
const regionOptions = computed(() => {
  const set = new Set();
  for (const a of data.value.accounts) if (a.region) set.add(a.region);
  return [...set].sort().map((r) => ({ label: r, value: r }));
});
const visibleAccounts = computed(() =>
  data.value.accounts.filter(
    (a) =>
      (!acctSearch.value || a.name?.includes(acctSearch.value.trim())) &&
      (!acctRegion.value || a.region === acctRegion.value),
  ),
);

// 账号清单 list 列（账号/区域/门店/KOS昵称/账号类型 + 已发布/已推送）
const accountColumns = [
  { title: '账号', key: 'name', width: 230, ellipsis: true },
  { title: '区域', dataIndex: 'region', key: 'region', width: 110, ellipsis: true, customRender: ({ text }) => text || '-' },
  { title: '门店', dataIndex: 'store', key: 'store', width: 150, ellipsis: true, customRender: ({ text }) => text || '-' },
  { title: 'KOS昵称', dataIndex: 'kosNick', key: 'kosNick', width: 110, ellipsis: true, customRender: ({ text, record }) => text || record.name || '-' },
  { title: '账号类型', key: 'accountType', width: 100 },
  { title: '已发布', dataIndex: 'published', key: 'published', width: 78, align: 'right', sorter: (a, b) => a.published - b.published },
  { title: '已推送', dataIndex: 'pushed', key: 'pushed', width: 78, align: 'right', sorter: (a, b) => a.pushed - b.pushed },
];

const TYPE_COLORS = { 投喂KOS: 'purple', 投喂账号: 'purple', CE运营: 'blue', 全国账户: 'geekblue', 陪跑KOS: 'orange', 新增KOS: 'cyan' };
const typeColor = (t) => TYPE_COLORS[t] || 'default';

const unpublishedColumns = [
  { title: '标题', dataIndex: 'title', key: 'title', ellipsis: true },
  { title: '话题', key: 'topicTags', width: 200, ellipsis: true, customRender: ({ text: _t, record }) => (record.topicTags ?? []).join('、') || '-' },
  { title: '人群', key: 'audienceTags', width: 160, ellipsis: true, customRender: ({ text: _t, record }) => (record.audienceTags ?? []).join('、') || '-' },
  { title: 'KOS账号', dataIndex: 'kosUserName', key: 'kosUserName', width: 180, ellipsis: true },
  { title: '状态', dataIndex: 'statusName', key: 'statusName', width: 110 },
  { title: '更新时间', key: 'updatedAt', width: 160, customRender: ({ text: _t, record }) => fmtTime(record.updatedAt) },
];

// 种草/转化板块内选题分布表（全量已发布口径，按目标过滤）
const breakdownColumns = [
  { title: '分类', dataIndex: 'name', key: 'name', ellipsis: true },
  { title: '篇数', dataIndex: 'notes', key: 'notes', width: 56, align: 'right' },
  { title: '曝光', key: 'exposure', width: 78, align: 'right', customRender: ({ record }) => fmt(record.exposure) },
  { title: '阅读', key: 'reads', width: 78, align: 'right', customRender: ({ record }) => fmt(record.reads) },
  { title: '互动', key: 'interacts', width: 78, align: 'right', customRender: ({ record }) => fmt(record.interacts) },
  { title: '篇均阅读', key: 'avgReads', width: 82, align: 'right', customRender: ({ record }) => avgNum(record.avgReads) },
];

const fmt = (n) => (n ?? 0).toLocaleString();
// 篇均口径：总量 ÷ 已发布笔记数（保留 1 位小数，无已发布时为 0）
const avg = (n) => {
  const base = s.value.publishedCount || 0;
  if (!base) return '0';
  const v = (n ?? 0) / base;
  return v >= 100 ? Math.round(v).toLocaleString() : (Math.round(v * 10) / 10).toLocaleString();
};
const fmtTime = (t) => (t ? dayjs(t).format('YYYY-MM-DD HH:mm') : '-');
const fmtDate = (t) => (t ? dayjs(t).format('MM-DD HH:mm') : '');
const avgNum = (v) =>
  (v ?? 0) >= 100 ? Math.round(v).toLocaleString() : (Math.round((v ?? 0) * 10) / 10).toLocaleString();

function statusColor(st) {
  if (st === 6) return 'green';
  if (st === 5 || st === 7) return 'red';
  if (st === 8) return 'orange';
  return 'blue';
}

function rangeParams() {
  if (dateRange.value && dateRange.value.length === 2 && dateRange.value[0] && dateRange.value[1]) {
    return { start: dateRange.value[0], end: dateRange.value[1] };
  }
  if (quick.value === 'all') return {};
  const days = Number(quick.value);
  return { start: dayjs().subtract(days - 1, 'day').format('YYYY-MM-DD'), end: dayjs().format('YYYY-MM-DD') };
}

async function reload() {
  loading.value = true;
  try {
    const res = await getAiPushOverview({ brandId: auth.currentBrandId ?? 6, ...rangeParams() });
    data.value = { ...emptySummary(), ...res, summary: { ...emptySummary(), ...(res.summary ?? {}) } };
    syncError.value = '';
  } catch (e) {
    message.error(e.message || '加载AI笔记分析失败');
  } finally {
    loading.value = false;
  }
}

function onQuickChange() {
  dateRange.value = null; // 快捷区间与自选日期互斥
  reload();
}

function onDateChange() {
  // 只更新选择，点「搜索」才发请求；选了日期取消快捷选中，清空回退近30天
  quick.value = dateRange.value?.length === 2 && dateRange.value[0] ? null : '30';
}

async function onSync() {
  syncing.value = true;
  try {
    const res = await triggerAiPushSync({ brandId: 6 });
    if (res?.error) {
      syncError.value = res.error;
      message.warning(res.error);
    } else {
      message.success(`同步完成：拉取 ${res.pulled} 条 / 落库 ${res.upserted} 条`);
      await reload();
    }
  } catch (e) {
    message.error(e.message || '同步失败');
  } finally {
    syncing.value = false;
  }
}

function openNote(n) {
  if (n.isDead) {
    message.info('该笔记已被 KOS 删除');
    return;
  }
  if (n.noteUrl) window.open(n.noteUrl, '_blank');
  else message.info('该笔记暂无链接');
}

// ── 单篇四维拆解（标题/内容/文末引导/配图）──
const drawerOpen = ref(false);
const analyzing = ref(false);
const analysis = ref(null);
const noteDimList = [
  { key: 'title', label: '标题' },
  { key: 'content', label: '内容' },
  { key: 'ending', label: '文末引导' },
  { key: 'images', label: '配图' },
];

async function openAnalysis(n, refresh = false) {
  if (!n.noteId) {
    message.info('该笔记暂无笔记ID，无法分析');
    return;
  }
  drawerOpen.value = true;
  analyzing.value = true;
  if (!refresh) analysis.value = null;
  try {
    const res = await analyzeAiPushNote({ brandId: 6, noteId: n.noteId, refresh });
    analysis.value = res;
  } catch (e) {
    message.error(e.message || '分析失败，请重试');
    if (!analysis.value) drawerOpen.value = false;
  } finally {
    analyzing.value = false;
  }
}

// ── 优质笔记共性分析（曝光+阅读+互动综合分 Top10）──
const topAnalyzing = ref(false);
const topData = ref(null);
const topDimList = [
  { key: 'overview', label: '总述' },
  { key: 'title', label: '标题' },
  { key: 'content', label: '内容' },
  { key: 'ending', label: '文末引导' },
  { key: 'images', label: '配图' },
  { key: 'suggestion', label: '可复用建议' },
];
const topColumns = [
  { title: '#', key: 'rank', width: 36 },
  { title: '标题', key: 'title', ellipsis: true },
  { title: 'KOS账号', dataIndex: 'kosUserName', key: 'kosUserName', width: 130, ellipsis: true },
  { title: '曝光', key: 'exposure', width: 80, align: 'right', customRender: ({ record }) => fmt(record.exposure) },
  { title: '阅读', key: 'views', width: 80, align: 'right', customRender: ({ record }) => fmt(record.views) },
  { title: '互动', key: 'engage', width: 70, align: 'right', customRender: ({ record }) => fmt(record.engage) },
  { title: '综合分', dataIndex: 'score', key: 'score', width: 70, align: 'right' },
  { title: '操作', key: 'action', width: 64 },
];
// 种草/转化板块拆解样本表（半宽面板精简列，标题带笔记链接）
const goalColumns = [
  { title: '#', key: 'rank', width: 32 },
  { title: '拆解样本 Top10（点击标题看原笔记）', key: 'title', ellipsis: true },
  { title: '曝光', key: 'exposure', width: 68, align: 'right', customRender: ({ record }) => fmt(record.exposure) },
  { title: '阅读', key: 'views', width: 68, align: 'right', customRender: ({ record }) => fmt(record.views) },
  { title: '互动', key: 'engage', width: 58, align: 'right', customRender: ({ record }) => fmt(record.engage) },
  { title: '操作', key: 'action', width: 60 },
];

async function runTopAnalysis(refresh = false) {
  topAnalyzing.value = true;
  try {
    const res = await analyzeAiPushTop({ brandId: 6, ...rangeParams(), topic: topicFilter.value || undefined, refresh });
    topData.value = res;
  } catch (e) {
    message.error(e.message || '优质笔记分析失败，请重试');
  } finally {
    topAnalyzing.value = false;
  }
}

// ── 种草/转化板块拆解（全量口径，12h 缓存）──
const goalData = ref({ seeding: null, conversion: null });
const goalAnalyzing = ref({ seeding: false, conversion: false });

async function runGoalAnalysis(g, refresh = false) {
  goalAnalyzing.value[g.key] = true;
  try {
    const res = await analyzeAiPushGoal({ brandId: 6, goal: g.goal, refresh });
    goalData.value[g.key] = res;
  } catch (e) {
    message.error(e.message || `「${g.goal}」拆解失败，请重试`);
  } finally {
    goalAnalyzing.value[g.key] = false;
  }
}

// 拆解文本渲染：先转义，再高亮【公式】（黄底）、**加粗**、换行
function fmtDim(text) {
  if (!text) return '<span style="color:#94a3b8">（无内容）</span>';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/【([^】]+)】/g, '<span class="hl">【$1】</span>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br>');
}

// 下载：按当前 tab/筛选/排序导出 Excel
function onExport() {
  const m = noteTab.value === 'published';
  const rows = m
    ? filteredNotes.value.map((n) => ({
        标题: n.title ?? '',
        KOS账号: n.kosUserName ?? '',
        状态: n.isDead ? '已删除' : '已发布',
        笔记UID: n.noteId ?? '',
        话题: (n.topicTags ?? []).join('、'),
        人群: (n.audienceTags ?? []).join('、'),
        发布时间: fmtTime(n.publishTime),
        曝光: n.metrics?.exposure ?? 0,
        阅读: n.metrics?.views ?? 0,
        互动: n.metrics?.engage ?? 0,
        点赞: n.metrics?.likes ?? 0,
        评论: n.metrics?.comments ?? 0,
        收藏: n.metrics?.collects ?? 0,
        分享: n.metrics?.shares ?? 0,
        关注: n.metrics?.follow ?? 0,
        笔记链接: n.noteUrl ?? '',
      }))
    : filteredUnpublished.value.map((n) => ({
        标题: n.title ?? '',
        KOS账号: n.kosUserName ?? '',
        话题: (n.topicTags ?? []).join('、'),
        人群: (n.audienceTags ?? []).join('、'),
        状态: n.statusName ?? '',
        更新时间: fmtTime(n.updatedAt),
      }));
  if (!rows.length) {
    message.warning('当前筛选下没有可导出的数据');
    return;
  }
  exportExcel([{ name: m ? '已发布笔记' : '未发布笔记', rows }], `AI笔记分析-${m ? '已发布' : '未发布'}-${dayjs().format('YYYYMMDD')}`);
}

onMounted(reload);
</script>

<style scoped>
.stat-row {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 12px;
  margin-bottom: 10px;
}

@media (max-width: 1400px) {
  .stat-row {
    grid-template-columns: repeat(3, 1fr);
  }
}

.stat-card {
  background: #fff;
  border: 1px solid #f1f5f9;
  border-radius: 10px;
  padding: 12px 16px;
}

.stat-card.good .stat-num { color: #16a34a; }
.stat-card.warn .stat-num { color: #d97706; }

.stat-num {
  font-size: 22px;
  font-weight: 700;
  color: #1e293b;
  line-height: 1.2;
}

.stat-label {
  font-size: 12px;
  color: var(--color-text-secondary, #94a3b8);
  margin-top: 2px;
}

.mini-row {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  font-size: 12px;
  color: #64748b;
  padding: 4px 2px 14px;
}

.sync-time { color: #94a3b8; }

/* 种草/转化总结：两栏板块（聚合表 + AI 拆解） */
.insight-title { margin-top: 2px; }

/* 板块内目标汇总行（加大加粗，一眼可见） */
.goal-line {
  margin-top: 2px;
  font-size: 13px;
  font-weight: 600;
  color: #334155;
}

/* 全量指标视图：4 列，与漏斗卡区分（深色数字） */
.totals-row {
  grid-template-columns: repeat(4, 1fr);
}

.stat-card.total .stat-num { color: #0f172a; }

.stat-card.total {
  border-left: 3px solid #6366f1;
}

.insight-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin-bottom: 18px;
}

@media (max-width: 1400px) {
  .insight-grid { grid-template-columns: 1fr; }
}

.insight-panel {
  background: #fff;
  border: 1px solid #f1f5f9;
  border-radius: 10px;
  padding: 12px 14px;
  min-width: 0;
}

.insight-head {
  font-size: 13px;
  font-weight: 600;
  color: #1e293b;
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.insight-text {
  font-size: 12px;
  color: #64748b;
  line-height: 1.7;
  margin: 0 0 10px;
}

.section-title {
  font-size: 14px;
  font-weight: 600;
  color: #1e293b;
  margin: 6px 0 10px;
  display: flex;
  align-items: center;
}

.muted { color: #94a3b8; font-weight: 400; margin-left: 6px; }

.account-list {
  margin-bottom: 4px;
}

/* 收紧分页器自身的高度留白（antd 默认上下 16px 偏大） */
.account-list :deep(.ant-pagination) {
  margin: 4px 0 0;
}

.account-list :deep(tbody tr) {
  cursor: pointer;
}

.account-list :deep(tr.acct-row-active td) {
  background: #eff6ff;
}

/* 展开明细：账号行展开后按行展示推送素材（标题/推送时间/素材状态） */
.acct-items {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 2px 0;
}

.acct-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 3px 0;
  font-size: 12px;
  line-height: 20px;
}

.item-idx {
  flex: none;
  width: 20px;
  text-align: right;
  color: #999;
}

.item-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.item-title.link {
  color: #2563eb;
}

.item-title.link:hover {
  text-decoration: underline;
}

.item-time {
  flex: none;
  width: 130px;
  color: #999;
}

.item-status {
  flex: none;
  margin-right: 0;
}

.acct-cell {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

/* 行内封面缩略图（3:4 竖图，无封面回退文字头像） */
.acct-cover {
  width: 30px;
  height: 40px;
  border-radius: 6px;
  object-fit: cover;
  background: #f1f5f9;
  flex: none;
}

.acct-name {
  font-weight: 600;
  color: #1e293b;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.avatar.sm {
  width: 28px;
  height: 28px;
  font-size: 13px;
}

.avatar {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  color: #fff;
  font-size: 16px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
}

.avatar.c0 { background: #6366f1; }
.avatar.c1 { background: #ec4899; }
.avatar.c2 { background: #14b8a6; }
.avatar.c3 { background: #f59e0b; }
.avatar.c4 { background: #8b5cf6; }
.avatar.c5 { background: #0ea5e9; }

.wall {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 14px;
}

@media (max-width: 1500px) {
  .wall { grid-template-columns: repeat(4, 1fr); }
}

.card {
  border: 1px solid #f1f5f9;
  border-radius: 12px;
  overflow: hidden;
  cursor: pointer;
  background: #fff;
  transition: transform 0.15s, box-shadow 0.2s;
}

.card:hover {
  transform: translateY(-2px);
  box-shadow: 0 6px 18px rgba(15, 23, 42, 0.12);
}

.cover {
  position: relative;
  aspect-ratio: 3 / 4;
  background: #f1f5f9;
}

.cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.cover-ph {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 40px;
}

/* 卡片封面上的 AI 分析入口：常显（悬停显形太隐蔽，12-23 用户找不到） */
.analyze-btn {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  border: none;
  background: linear-gradient(to top, rgba(15, 23, 42, 0.82), rgba(15, 23, 42, 0.55));
  color: #fff;
  font-size: 12px;
  line-height: 26px;
  cursor: pointer;
  padding: 0;
}

.analyze-btn:hover { background: linear-gradient(to top, rgba(99, 102, 241, 0.9), rgba(99, 102, 241, 0.6)); }

.analyze-btn:disabled { cursor: not-allowed; }

/* 拆解结果纸面：仿拆解模板（米色底 + 黑字 + 黄底高亮公式行） */
.analysis-paper {
  background: #fdf9f0;
  border: 1px solid #f0e6d2;
  border-radius: 10px;
  padding: 14px 16px;
}

.pa-head {
  display: flex;
  gap: 12px;
  margin-bottom: 12px;
}

.pa-cover {
  width: 72px;
  height: 96px;
  object-fit: cover;
  border-radius: 8px;
  background: #f1f5f9;
  flex: none;
}

.pa-cover.ph {
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 28px;
}

.pa-meta { min-width: 0; }

.pa-title {
  font-size: 14px;
  font-weight: 600;
  color: #1e293b;
  line-height: 1.5;
}

.pa-sub { font-size: 12px; color: #64748b; margin-top: 4px; }

.pa-link { font-size: 12px; margin-top: 6px; display: inline-block; }

.pa-block { margin-bottom: 12px; }

.pa-block:last-child { margin-bottom: 0; }

.pa-label {
  display: inline-block;
  font-size: 12px;
  font-weight: 700;
  color: #fff;
  background: #1e293b;
  border-radius: 4px;
  padding: 1px 8px;
  margin-bottom: 6px;
}

.pa-text {
  font-size: 13px;
  color: #2b2b2b;
  line-height: 1.85;
}

/* 黄底高亮：拆解公式行（【】包住的部分） */
.pa-text :deep(.hl),
.analysis-paper :deep(.hl) {
  background: linear-gradient(transparent 58%, #ffe08a 42%);
  padding: 0 2px;
  font-weight: 600;
}

.pa-raw {
  font-size: 12px;
  color: #78716c;
  line-height: 1.8;
  white-space: pre-wrap;
  word-break: break-word;
}

.pa-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 4px;
  padding-top: 10px;
  border-top: 1px dashed #e7ddc8;
}

/* 优质笔记分析面板 */
.top-panel { margin-bottom: 18px; }

.top-contrast {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px;
  font-size: 12px;
  color: #475569;
  margin-bottom: 8px;
}

.top-table :deep(.ant-table-thead > tr > th) {
  padding: 6px 8px;
}

.top-table :deep(.ant-table-tbody > tr > td) {
  padding: 5px 8px;
}

/* 种草/转化板块拆解样本表：融入米色纸面 */
.goal-sample :deep(.ant-table),
.goal-sample :deep(.ant-table-thead > tr > th),
.goal-sample :deep(.ant-table-tbody > tr > td) {
  background: transparent;
}

.goal-sample :deep(.ant-table-thead > tr > th) {
  padding: 4px 6px;
}

.goal-sample :deep(.ant-table-tbody > tr > td) {
  padding: 4px 6px;
}

.goal-sample :deep(.ant-table-tbody > tr:hover > td) {
  background: rgba(240, 230, 210, 0.5);
}

.ai-tag {
  position: absolute;
  top: 8px;
  left: 8px;
  background: rgba(99, 102, 241, 0.92);
  color: #fff;
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 10px;
}

/* 已删除笔记：置灰 + 右上红标 */
.card.dead {
  opacity: 0.55;
  cursor: default;
}

.card.dead .cover img,
.card.dead .cover-ph {
  filter: grayscale(0.9);
}

.dead-tag {
  position: absolute;
  top: 8px;
  right: 8px;
  background: rgba(220, 38, 38, 0.92);
  color: #fff;
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 10px;
}

.title {
  padding: 8px 10px 2px;
  font-size: 13px;
  font-weight: 600;
  color: #1e293b;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  min-height: 36px;
}

.author {
  padding: 0 10px;
  font-size: 12px;
  color: #94a3b8;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pub-time { margin-left: 6px; }

.metrics {
  display: flex;
  gap: 8px;
  padding: 6px 10px 2px;
  font-size: 12px;
  color: var(--color-text-secondary, #64748b);
}

.foot {
  padding: 4px 10px 10px;
  font-size: 12px;
  color: #94a3b8;
}

.foot.nomatch { color: #cbd5e1; }
</style>

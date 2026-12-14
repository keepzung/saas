<template>
  <PageWrapper title="任务列表" subtitle="管理各种类型的内容创作任务，以可视化的方式帮助运营管理者追踪执行过程和完成情况。">
    <FilterTopbar>
      <a-input v-model:value="keyword" style="width: 180px" placeholder="任务名称" allow-clear @pressEnter="load" />
      <a-select v-model:value="statusFilter" style="width: 140px" placeholder="任务状态" allow-clear>
        <a-select-option value="active">进行中</a-select-option>
        <a-select-option value="expired">已截止</a-select-option>
        <a-select-option value="voided">已作废</a-select-option>
      </a-select>
      <a-range-picker v-model:value="dateRange" value-format="YYYY-MM-DD" />
      <a-switch v-model:checked="hideVoided" size="small" />
      <span class="switch-label">不显示已作废的任务</span>
      <a-button type="text" @click="load"><ReloadOutlined /></a-button>
    </FilterTopbar>

    <div class="tl-body">
      <div class="tl-head">
        <span class="tl-title">任务列表</span>
        <a-button v-if="!isEmployee" size="small" :loading="exporting" @click="exportAll">
          <DownloadOutlined /> 一键导出
        </a-button>
        <a-radio-group v-model:value="viewMode" size="small" button-style="solid">
          <a-radio-button value="card">卡片</a-radio-button>
          <a-radio-button value="list">列表</a-radio-button>
        </a-radio-group>
      </div>

      <a-spin :spinning="loading">
        <!-- 卡片视图 -->
        <div v-if="viewMode === 'card'" class="card-grid">
          <div v-for="t in list" :key="t.id" class="task-card">
            <div class="tcard-head">
              <span class="tcard-name">{{ t.name }}</span>
              <span class="tcard-status" :class="t.effective_status">{{ statusLabel(t.effective_status) }}</span>
            </div>
            <div class="tcard-field"><span>任务平台：</span>{{ platformLabel(t.platform) }}</div>
            <div class="tcard-field"><span>参与任务的团队：</span>{{ teamLabel(t) }}</div>
            <div class="tcard-field"><span>参与账号类型：</span>{{ typeLabel(t.account_types) }}</div>
            <div class="tcard-field"><span>任务时间：</span>{{ fmtDate(t.start_time) }} 至 {{ fmtDate(t.end_time) }}</div>
            <div class="tcard-field" v-if="t.hashtags?.length"><span>指定话题：</span><a-tag v-for="h in t.hashtags" :key="h" color="blue">#{{ h }}</a-tag></div>
            <div class="tcard-field" v-if="t.require_min_words || t.require_min_images">
              <span>创作要求：</span>
              {{ [t.require_min_words ? `正文≥${t.require_min_words}字` : '', t.require_min_images ? `配图≥${t.require_min_images}张` : ''].filter(Boolean).join(' · ') }}
            </div>
            <div class="tcard-field"><span>创建时间：</span>{{ fmtDate(t.created_at) }}</div>
            <div class="tcard-progress">
              <div class="tp-labels">
                <span class="tp-done">已完成 {{ t.completion_rate }}%</span>
                <span class="tp-undone">{{ (100 - t.completion_rate).toFixed(2) }}% 未完成</span>
              </div>
              <div class="tp-bar"><div class="tp-in" :style="{ width: `${t.completion_rate}%` }" /></div>
              <div class="tp-sub">{{ t.account_finished }}/{{ t.account_total }} 账号有产出 · 笔记 {{ t.note_total }} 篇</div>
            </div>
            <div class="tcard-ops">
              <template v-if="!isEmployee">
                <a-button size="small" type="primary" @click="goDetail(t)">查看详情</a-button>
                <a-button v-if="t.effective_status !== 'voided'" size="small" @click="goEdit(t)">修改</a-button>
                <a-button v-if="t.effective_status !== 'voided'" size="small" danger @click="voidTask(t)">任务作废</a-button>
                <a-button size="small" @click="exportTask(t)">导出数据</a-button>
              </template>
              <a-button
                v-else-if="t.effective_status === 'active' || canClaimHistory"
                type="primary"
                size="small"
                @click="goClaim(t)"
              >
                领取任务，去创作
              </a-button>
              <span v-else class="muted-hint">任务已截止</span>
            </div>
          </div>
        </div>

        <!-- 列表视图 -->
        <a-table
          v-else
          :data-source="list"
          :columns="columns"
          row-key="id"
          :pagination="{ total, current: page, pageSize, showTotal: (n) => `共 ${n} 条` }"
          @change="onTableChange"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'name'">
              <a v-if="!isEmployee" @click="goDetail(record)">{{ record.name }}</a>
              <span v-else>{{ record.name }}</span>
            </template>
            <template v-else-if="column.key === 'status'">
              <span class="tcard-status" :class="record.effective_status">{{ statusLabel(record.effective_status) }}</span>
            </template>
            <template v-else-if="column.key === 'rate'">
              {{ record.completion_rate }}%
            </template>
          </template>
        </a-table>
        <div v-if="viewMode === 'card' && list.length" class="tl-footer">
          <a-pagination v-model:current="page" :total="total" :page-size="pageSize" @change="load" />
        </div>
        <a-empty
          v-if="!list.length && !loading"
          :description="
            isEmployee
              ? scopedInfo.unbound
                ? '暂无指派给你的任务；如列表持续为空，请联系管理员确认任务指派或矩阵号绑定'
                : '暂无指派给你的任务'
              : '暂无任务，点击「派发新任务」创建'
          "
        />
      </a-spin>
    </div>
  </PageWrapper>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { message, Modal } from 'ant-design-vue';
import { ReloadOutlined, DownloadOutlined } from '@ant-design/icons-vue';
import PageWrapper from '../../components/PageWrapper.vue';
import FilterTopbar from '../../components/FilterTopbar.vue';
import { useAuthStore } from '../../stores/auth';
import { getContentTasks, getContentTaskDetail, voidContentTask } from '../../api/contentpro';
import { exportExcel } from '../../utils/excel';

const router = useRouter();
const auth = useAuthStore();
const brandId = computed(() => auth.currentBrandId ?? 1);

const list = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);
const loading = ref(false);
const keyword = ref('');
const statusFilter = ref(null);
const dateRange = ref(null);
const hideVoided = ref(true);
const viewMode = ref('card');

// 员工（SALES）只读视角：仅看指派给自己的任务，不出现管理操作
const isEmployee = computed(() => auth.user?.role === 'SALES');
// 东风奕境（7）：新账号默认领取存量任务，已截止的历史任务也允许领取（产出不计入任务期完成度）
const canClaimHistory = computed(() => brandId.value === 7);
const scopedInfo = ref({ scoped: false, unbound: false });

const columns = [
  { title: '任务名称', key: 'name', dataIndex: 'name' },
  { title: '团队', key: 'team', dataIndex: 'team' },
  { title: '账号总数', dataIndex: 'account_total', width: 90 },
  { title: '有产出账号', dataIndex: 'account_finished', width: 100 },
  { title: '笔记数', dataIndex: 'note_total', width: 80 },
  { title: '完成度', key: 'rate', width: 90 },
  { title: '状态', key: 'status', width: 90 },
  { title: '创建时间', dataIndex: 'created_at', width: 120 },
];

const statusLabel = (s) => ({ active: '进行中', expired: '已截止', voided: '已作废' }[s] ?? s);
const platformLabel = (p) => ({ xhs: '小红书', douyin: '抖音' }[p] ?? p ?? '小红书');
const teamLabel = (t) => {
  if (t.scope_type === 'users') return '指定员工';
  return t.scope_type === 'regions' && t.regions?.length ? t.regions.join('、') : '全部大区';
};
const typeLabel = (types) => {
  if (!types?.length) return '不限';
  const map = { KOS: '仅KOS', KOB: '仅KOB',素人: '仅素人' };
  return types.map((x) => map[x] ?? x).join(' / ');
};
const fmtDate = (s) => (s ? new Date(s).toLocaleDateString('zh-CN').replaceAll('/', '-') : '-');

const load = async () => {
  loading.value = true;
  try {
    const res = await getContentTasks({
      brandId: brandId.value,
      page: page.value,
      page_size: pageSize.value,
      keyword: keyword.value || undefined,
      status: statusFilter.value === 'voided' ? 'voided' : undefined,
      hideVoided: statusFilter.value === 'voided' || !hideVoided.value ? '0' : '1',
    });
    let rows = res?.list ?? [];
    if (statusFilter.value && statusFilter.value !== 'voided') {
      rows = rows.filter((x) => x.effective_status === statusFilter.value);
    }
    if (dateRange.value?.length === 2) {
      rows = rows.filter((x) => {
        const d = new Date(x.created_at).toISOString().slice(0, 10);
        return d >= dateRange.value[0] && d <= dateRange.value[1];
      });
    }
    list.value = rows;
    total.value = res?.total ?? 0;
    scopedInfo.value = { scoped: !!res?.scoped, unbound: !!res?.unbound };
  } finally {
    loading.value = false;
  }
};

const onTableChange = (p) => {
  page.value = p.current;
  load();
};

const goDetail = (t) => router.push(`/kox_task/content-task/task-detail?id=${t.id}`);
const goEdit = (t) => router.push(`/kox_task/content-task/create-task?id=${t.id}`);
// 员工领取任务：跳转 H5 创作流程（复制文案/保存图片/去小红书发布）
const goClaim = (t) => router.push({ path: '/m/aigc/create', query: { taskId: t.id } });

const voidTask = (t) => {
  Modal.confirm({
    title: `确认作废任务「${t.name}」？作废后不可恢复。`,
    okText: '作废',
    okType: 'danger',
    onOk: async () => {
      await voidContentTask(t.id, { brandId: brandId.value });
      message.success('已作废');
      await load();
    },
  });
};

// 单任务 → 双 sheet（每行标注所属任务与任务时间）
const fmtDateTime = (s) => (s ? new Date(s).toLocaleString('zh-CN', { hour12: false }) : '');
const taskWindow = (d) => `${fmtDate(d?.start_time)} 至 ${fmtDate(d?.end_time)}`;

const taskSheets = (d) => {
  const accRows = (d?.accounts ?? []).map((a, i) => ({
    任务名称: d?.name ?? '',
    任务时间: taskWindow(d),
    序号: i + 1,
    账号昵称: a.nickname,
    账号UID: a.uid ?? '',
    人员姓名: a.owner ?? '',
    账号类型: a.account_type,
    大区: a.region ?? '',
    门店: a.store ?? '',
    任务期笔记数: a.note_count,
    是否完成: a.finished ? '完成' : '未完成',
  }));
  const noteRows = (d?.accounts ?? []).flatMap((a) =>
    (a.notes ?? []).map((n) => ({
      任务名称: d?.name ?? '',
      任务时间: taskWindow(d),
      账号昵称: a.nickname,
      账号UID: a.uid ?? '',
      笔记标题: n.title,
      笔记UID: n.note_id,
      发布时间: fmtDateTime(n.publish_time),
      曝光: n.exposure ?? 0,
      阅读: n.views ?? 0,
      点赞: n.likes ?? 0,
      评论: n.comments ?? 0,
      收藏: n.collects ?? 0,
      分享: n.shares ?? 0,
      笔记链接: n.note_url ?? '',
    })),
  );
  const sheets = [{ name: '账号清单', rows: accRows }];
  if (noteRows.length) sheets.push({ name: '笔记明细', rows: noteRows });
  return { sheets, accCount: accRows.length, noteCount: noteRows.length };
};

const exportTask = async (t) => {
  const detail = await getContentTaskDetail(t.id, { brandId: brandId.value });
  const { sheets, accCount, noteCount } = taskSheets(detail);
  exportExcel(sheets, `任务-${t.name}`);
  message.success(`已导出：账号 ${accCount} 条、笔记 ${noteCount} 条`);
};

// 页面级一键导出：当前筛选下的全部任务汇总（账号清单 + 笔记明细，逐任务标注）
const exporting = ref(false);
const exportAll = async () => {
  exporting.value = true;
  try {
    // 逐页拉全当前筛选的任务（与 load 同参数）
    const tasks = [];
    for (let p = 1; ; p++) {
      const res = await getContentTasks({
        brandId: brandId.value,
        page: p,
        page_size: pageSize.value,
        keyword: keyword.value || undefined,
        status: statusFilter.value === 'voided' ? 'voided' : undefined,
        hideVoided: statusFilter.value === 'voided' || !hideVoided.value ? '0' : '1',
      });
      const rows = res?.list ?? [];
      tasks.push(...rows);
      if (tasks.length >= (res?.total ?? 0) || !rows.length) break;
    }
    let accRows = [];
    let noteRows = [];
    for (const t of tasks) {
      const detail = await getContentTaskDetail(t.id, { brandId: brandId.value });
      const { sheets } = taskSheets(detail);
      accRows = accRows.concat(sheets[0].rows);
      if (sheets[1]) noteRows = noteRows.concat(sheets[1].rows);
    }
    if (!tasks.length) {
      message.warning('当前筛选下没有可导出的任务');
      return;
    }
    const sheets = [{ name: '账号清单', rows: accRows }];
    if (noteRows.length) sheets.push({ name: '笔记明细', rows: noteRows });
    exportExcel(sheets, `内容创作任务汇总-${new Date().toLocaleDateString('zh-CN').replaceAll('/', '-')}`);
    message.success(`已导出 ${tasks.length} 个任务：账号 ${accRows.length} 条、笔记 ${noteRows.length} 条`);
  } catch (e) {
    message.error(e?.message || '导出失败');
  } finally {
    exporting.value = false;
  }
};

onMounted(load);
</script>

<style scoped>
.switch-label {
  color: #64748b;
  font-size: 13px;
}

.tl-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 14px 20px;
  background: #fff;
  margin: 0 20px 16px;
  border-radius: 16px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
}

.tl-head {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 14px;
}

.tl-title {
  font-weight: 600;
  color: #1e293b;
}

.tl-footer {
  display: flex;
  justify-content: center;
  padding: 16px 0 6px;
}

.card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(330px, 1fr));
  gap: 14px;
}

.task-card {
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  padding: 16px;
  background: linear-gradient(180deg, #fbfdff, #fff);
}

.tcard-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 10px;
}

.tcard-name {
  font-weight: 700;
  color: #1e293b;
  font-size: 15px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tcard-status {
  flex: 0 0 auto;
  font-size: 12px;
  color: #94a3b8;
}

.tcard-status.active {
  color: #16a34a;
}

.tcard-status.expired {
  color: #d97706;
}

.tcard-status.voided {
  color: #dc2626;
  text-decoration: line-through;
}

.tcard-field {
  color: #475569;
  font-size: 12.5px;
  padding: 3px 0;
}

.tcard-field span {
  color: #94a3b8;
}

.tcard-progress {
  margin-top: 12px;
}

.tp-labels {
  display: flex;
  justify-content: space-between;
  font-size: 12.5px;
}

.tp-done {
  color: #16a34a;
  font-weight: 600;
}

.tp-undone {
  color: #94a3b8;
}

.tp-bar {
  margin-top: 6px;
  height: 8px;
  border-radius: 4px;
  background: #e2e8f0;
  overflow: hidden;
}

.tp-in {
  height: 100%;
  border-radius: 4px;
  background: linear-gradient(90deg, #16a34a, #4ade80);
  transition: width 0.4s;
}

.tp-sub {
  margin-top: 5px;
  color: #94a3b8;
  font-size: 11.5px;
}

.tcard-ops {
  margin-top: 12px;
  display: flex;
  gap: 8px;
}

.muted-hint {
  font-size: 12px;
  color: #94a3b8;
  align-self: center;
}
</style>

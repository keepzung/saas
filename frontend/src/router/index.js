import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from '../stores/auth';
import DefaultLayout from '../layouts/DefaultLayout.vue';

const routes = [
  {
    path: '/login',
    name: 'login',
    component: () => import('../views/LoginView.vue'),
    meta: { public: true, title: '登录' },
  },
  {
    path: '/welcome',
    name: 'welcome',
    component: () => import('../views/WelcomeView.vue'),
    meta: { public: false, title: '欢迎' },
  },
  {
    path: '/m/login',
    name: 'm-login',
    component: () => import('../views/mobile/MLoginView.vue'),
    meta: { public: true, title: '登录' },
  },
  {
    path: '/m',
    component: () => import('../layouts/MobileLayout.vue'),
    children: [
      {
        path: 'kox-task/task-list',
        component: () => import('../views/mobile/MTaskListView.vue'),
        meta: { title: '任务领用' },
      },
      {
        path: 'aigc/create',
        component: () => import('../views/mobile/MCreateView.vue'),
        meta: { title: 'AI 创作' },
      },
      {
        path: 'aigc/articles',
        component: () => import('../views/mobile/MArticlesView.vue'),
        meta: { title: '我的作品' },
      },
    ],
  },
  {
    path: '/',
    component: DefaultLayout,
    // 裸域名落地欢迎页（与登录后跳转一致）；旧值 /dashboard 是 CRM 数据总览，
    // 在乐允(12)等无 CRM 的工作区是空白页——2026-11-30 admin 实测误入
    redirect: '/welcome',
    children: [
      {
        path: 'dashboard',
        name: 'dashboard',
        component: () => import('../views/DashboardView.vue'),
        meta: { title: '数据总览' },
      },
      {
        path: 'customers',
        name: 'customers',
        component: () => import('../views/CustomersView.vue'),
        meta: { title: '客户列表' },
      },
      {
        path: 'orders',
        name: 'orders',
        component: () => import('../views/OrdersView.vue'),
        meta: { title: '订单列表' },
      },
      {
        path: '/users/manage',
        component: () => import('../views/system/UserManageView.vue'),
        meta: { title: '用户管理' },
      },
      {
        path: '/system/orgs',
        component: () => import('../views/system/OrgManageView.vue'),
        meta: { title: '组织管理' },
      },
      {
        path: '/project/manage/list',
        component: () => import('../views/project/ProjectListView.vue'),
        meta: { title: '项目列表' },
      },
      {
        path: '/kol/kol-source/list',
        component: () => import('../views/kol/KolSourceView.vue'),
        meta: { title: '达人广场' },
      },
      {
        path: '/kol/kol-source/mcn',
        component: () => import('../views/kol/KolMcnView.vue'),
        meta: { title: '机构管理' },
      },
      {
        path: '/kol/kol-manage/list',
        component: () => import('../views/kol/KolManageView.vue'),
        meta: { title: '达人库' },
      },
      {
        path: '/kol/review/list',
        component: () => import('../views/kol/KolReviewView.vue'),
        meta: { title: '变更审核' },
      },
      {
        path: '/kol/log',
        component: () => import('../views/kol/KolLogView.vue'),
        meta: { title: '操作日志' },
      },
      {
        path: '/content-center-pro/workbench/overview',
        component: () => import('../views/content/ContentOverviewView.vue'),
        meta: { title: '内容中心总览' },
      },
      {
        path: '/content-center-pro/campaign/content-package',
        component: () => import('../views/content/ContentPackageView.vue'),
        meta: { title: '内容包列表' },
      },
      {
        path: '/content-center-pro/campaign/batch-tasks',
        component: () => import('../views/content/BatchTaskView.vue'),
        meta: { title: '批量任务' },
      },
      {
        path: '/content-center-pro/config/products',
        component: () => import('../views/content/ProductConfigView.vue'),
        meta: { title: '产品配置' },
      },
      {
        path: '/kox_df/operation-analysis/overview',
        component: () => import('../views/kox/KoxOverviewView.vue'),
        meta: { title: 'KOX运营总览' },
      },
      {
        path: '/kox_df/operation-analysis/ranking',
        component: () => import('../views/kox/KoxRankingView.vue'),
        meta: { title: '排行榜单' },
      },
      {
        path: '/kox_df/operation-analysis/region-ranking',
        component: () => import('../views/kox/KoxRankingView.vue'),
        meta: { title: '区域排行', fixedDimension: 'region' },
      },
      {
        path: '/kox_df/operation-analysis/region-data',
        component: () => import('../views/kox/KoxRegionAnalysisView.vue'),
        meta: { title: '区域数据分析' },
      },
      {
        path: '/kox_df/operation-analysis/hot-content',
        component: () => import('../views/kox/KoxHotContentView.vue'),
        meta: { title: '热门内容' },
      },
      {
        path: '/kox_df/operation-analysis/ai-notes',
        component: () => import('../views/kox/KoxAiNotesView.vue'),
        meta: { title: 'AI笔记分析' },
      },
      {
        path: '/kox_df/operation-analysis/author-ranking',
        component: () => import('../views/kox/KoxRankingView.vue'),
        meta: { title: '账号排行', fixedDimension: 'account' },
      },
      {
        path: '/kox_df/operation-analysis/note-ranking',
        component: () => import('../views/kox/KoxNoteRankingView.vue'),
        meta: { title: '笔记排行' },
      },
      {
        path: '/kox_df/operation-analysis/staff-matrix',
        component: () => import('../views/kox/KoxStaffMatrixView.vue'),
        meta: { title: '员工矩阵分析' },
      },
      {
        path: '/kox_df/operation-analysis/dealer-ranking',
        component: () => import('../views/kox/KoxDealerOperationView.vue'),
        meta: { title: '经销商排行' },
      },
      {
        path: '/kox_df/operation-analysis/dealer',
        component: () => import('../views/kox/KoxDealerOperationView.vue'),
        meta: { title: '经销商运营' },
      },
      {
        path: '/kox_df/campaign-analysis/plans',
        component: () => import('../views/kox/KoxCampaignPlansView.vue'),
        meta: { title: '投放计划' },
      },
      {
        path: '/kox_df/campaign-analysis/project-reports',
        component: () => import('../views/kox/KoxProjectReportsView.vue'),
        meta: { title: '项目报表' },
      },
      {
        path: '/kox_df/campaign-analysis/add',
        component: () => import('../views/kox/KoxCampaignAddView.vue'),
        meta: { title: '新增项目' },
      },
      {
        path: '/kox_df/operation-analysis/feedback',
        component: () => import('../views/kox/KoxFeedbackAnalysisView.vue'),
        meta: { title: '反馈分析' },
      },
      {
        path: '/kox_df/operation-analysis/ai-briefing',
        component: () => import('../views/kox/KoxAiBriefingView.vue'),
        meta: { title: 'AI简报' },
      },
      {
        path: '/kox_df/operation-analysis/model-sales',
        component: () => import('../views/kox/KoxModelSalesView.vue'),
        meta: { title: '车型销量' },
      },
      {
        path: '/kox_df/sales/board',
        component: () => import('../views/kox/KoxMddSalesView.vue'),
        meta: { title: '销售看板' },
      },
      {
        path: '/kox_df/sales/category-insight',
        component: () => import('../views/kox/KoxMddCategoryInsightView.vue'),
        meta: { title: '种草转化分析' },
      },
      {
        path: '/kox_df/campaign-analysis/cycle-report',
        component: () => import('../views/kox/KoxCycleReportView.vue'),
        meta: { title: '周报表' },
      },
      {
        path: '/kox_df/monitoring/list',
        component: () => import('../views/kox/KoxMonitoringView.vue'),
        meta: { title: '监测列表' },
      },
      {
        path: '/kox_df/monitoring/add',
        component: () => import('../views/kox/KoxMonitoringAddView.vue'),
        meta: { title: '添加监测' },
      },
      {
        path: '/kox_df/monitoring/records',
        component: () => import('../views/kox/KoxMonitoringRecordsView.vue'),
        meta: { title: '添加记录' },
      },
      {
        path: '/kox_df/content-task/task-list',
        component: () => import('../views/kox/KoxTaskListView.vue'),
        meta: { title: '任务列表' },
      },
      {
        path: '/content-pro/workbench',
        component: () => import('../views/factory/WorkbenchView.vue'),
        meta: { title: '工作台总览' },
      },
      {
        path: '/content-pro/config/products',
        component: () => import('../views/factory/DataLibraryView.vue'),
        meta: { title: '资料库' },
      },
      {
        path: '/content-pro/config/material',
        component: () => import('../views/factory/MaterialLibraryView.vue'),
        meta: { title: '素材库' },
      },
      {
        path: '/content-pro/config/poster-templates',
        component: () => import('../views/factory/PosterTemplateView.vue'),
        meta: { title: '海报模板' },
      },
      {
        path: '/content-pro/config/strategies',
        component: () => import('../views/factory/StrategyView.vue'),
        meta: { title: '创作策略Pro' },
      },
      {
        path: '/content-pro/config/personas',
        component: () => import('../views/factory/PersonaPoolView.vue'),
        meta: { title: '人设管理', poolTab: 'persona' },
      },
      {
        path: '/content-pro/config/hooks',
        component: () => import('../views/factory/PersonaPoolView.vue'),
        meta: { title: '钩子管理', poolTab: 'hook' },
      },
      {
        path: '/content-pro/config/templates',
        component: () => import('../views/factory/TemplateLibraryView.vue'),
        meta: { title: '模板库' },
      },
      {
        path: '/content-pro/config/rules',
        component: () => import('../views/factory/RuleLibraryView.vue'),
        meta: { title: '知识库规则' },
      },
      {
        path: '/content-pro/config/cases',
        component: () => import('../views/factory/CaseLibraryView.vue'),
        meta: { title: '案例库' },
      },
      {
        path: '/content-pro/reports',
        component: () => import('../views/factory/ReportView.vue'),
        meta: { title: '运营报表' },
      },
      {
        path: '/dm/settings',
        component: () => import('../views/dm/DmSettingsView.vue'),
        meta: { title: '智能私信设置' },
      },
      {
        path: '/dm/sla',
        component: () => import('../views/dm/DmSettingsView.vue'),
        meta: { title: 'SLA 看板' },
      },
      {
        path: '/content-pro/content-factory/xhs-image-text-single',
        component: () => import('../views/factory/XhsSingleView.vue'),
        meta: { title: '小红书图文' },
      },
      {
        path: '/content-pro/content-factory/xhs-image-text-batch',
        component: () => import('../views/factory/XhsBatchView.vue'),
        meta: { title: '图文·批量' },
      },
      {
        path: '/content-pro/comment',
        component: () => import('../views/factory/CommentMaintainView.vue'),
        meta: { title: '评论维护' },
      },
      {
        path: '/content-pro/history',
        component: () => import('../views/factory/HistoryView.vue'),
        meta: { title: '历史记录' },
      },
      {
        path: '/content-pro/hot-content',
        component: () => import('../views/factory/HotContentAnalysisView.vue'),
        meta: { title: '热门内容分析' },
      },
      {
        path: '/content-pro/package',
        component: () => import('../views/factory/PackageProView.vue'),
        meta: { title: '内容包Pro' },
      },
      {
        path: '/content-pro/package/:id',
        component: () => import('../views/factory/PackageProDetailView.vue'),
        meta: { title: '内容包详情' },
      },
      {
        path: '/content-pro/audit',
        component: () => import('../views/factory/AuditView.vue'),
        meta: { title: '内容审核' },
      },
      {
        path: '/content-pro/claim-log',
        component: () => import('../views/factory/ClaimLogView.vue'),
        meta: { title: '领用记录' },
      },
      {
        path: '/kox_task/content-task/task-list',
        component: () => import('../views/task/ContentTaskListView.vue'),
        meta: { title: '任务列表' },
      },
      {
        path: '/kox_task/content-task/create-task',
        component: () => import('../views/task/ContentTaskCreateView.vue'),
        meta: { title: '派发新任务' },
      },
      {
        path: '/kox_task/content-task/task-detail',
        component: () => import('../views/task/ContentTaskDetailView.vue'),
        meta: { title: '任务详情' },
      },
      {
        path: '/brandcosinsight/monitor/brand',
        component: () => import('../views/insight/InsightBrandView.vue'),
        meta: { title: '品牌监测' },
      },
      {
        path: '/brandcosinsight/report/center',
        component: () => import('../views/insight/InsightReportView.vue'),
        meta: { title: '报告中心' },
      },
      {
        path: '/laigu/leads',
        component: () => import('../views/laigu/LaiguLeadView.vue'),
        meta: { title: '私信线索' },
      },
      {
        path: '/hotspot/radar',
        component: () => import('../views/hotspot/HotspotRadarView.vue'),
        meta: { title: '热点雷达' },
      },
      {
        path: '/hotspot/competitors',
        component: () => import('../views/hotspot/CompetitorView.vue'),
        meta: { title: '竞品分析' },
      },
      {
        path: '/hotspot/breakdown',
        component: () => import('../views/hotspot/BreakdownView.vue'),
        meta: { title: '爆款拆解' },
      },
      {
        path: '/hotspot/studio',
        component: () => import('../views/hotspot/VideoStudioView.vue'),
        meta: { title: '视频工坊' },
      },
      {
        path: '/hotspot/materials',
        component: () => import('../views/hotspot/HotspotMaterialView.vue'),
        meta: { title: '素材库' },
      },
      {
        path: '/hotspot/voices',
        component: () => import('../views/hotspot/VoiceStudioView.vue'),
        meta: { title: '我的音色' },
      },
      {
        path: '/hotspot/match',
        component: () => import('../views/hotspot/KolMatchView.vue'),
        meta: { title: '达人匹配' },
      },
      {
        path: '/geo/quote',
        component: () => import('../views/geo/GeoQuoteView.vue'),
        meta: { title: '报价计算器' },
      },
    ],
  },
  {
    path: '/:pathMatch(.*)*',
    redirect: '/welcome',
  },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
});

router.beforeEach(async (to) => {
  const auth = useAuthStore();
  if (!to.meta.public && !auth.isLoggedIn) {
    // 手机端 H5 未登录 → H5 登录页（支持 ?co= 带参直达）
    if (to.path.startsWith('/m/')) {
      return {
        path: '/m/login',
        query: { redirect: to.fullPath, ...(to.query.co ? { co: to.query.co } : {}) },
      };
    }
    return { path: '/login', query: { redirect: to.fullPath } };
  }
  if ((to.path === '/login' || to.path === '/m/login') && auth.isLoggedIn) {
    return to.path.startsWith('/m/') ? { path: '/m/kox-task/task-list' } : { path: '/welcome' };
  }
  // GEO 报价计算器：默认仅 ADMIN 可见，admin 可在「用户管理-分配权限」按人授权；
  // ADMIN 直放，其他用户须 moduleTree 含该路径才可达（未授权=拦截，含刷新直达）。
  // 刷新直达时 store 尚未加载用户信息，须先等 initWorkspace 完成再判，
  // 否则 auth.user 为空会把已授权用户也误拦
  if (to.path.startsWith('/geo/')) {
    if (auth.isLoggedIn && !auth.initialized) {
      try {
        await auth.initWorkspace();
      } catch {
        /* 鉴权失败由拦截器跳登录页 */
      }
    }
    const geoInTree = (nodes) =>
      (nodes ?? []).some(
        (n) => n.path === to.path || (n.children?.length && geoInTree(n.children)),
      );
    if (auth.user?.role !== 'ADMIN' && !geoInTree(auth.moduleTree)) {
      return { path: '/welcome' };
    }
  }
  if (
    to.path !== '/welcome' &&
    !to.path.startsWith('/m/') &&
    to.meta.public === undefined
  ) {
    if (auth.moduleTree.length > 0) {
      const allowed = new Set(['/welcome']);
      const walk = (nodes) => {
        for (const n of nodes ?? []) {
          if (n.children) walk(n.children);
          else if (n.path) allowed.add(n.path);
        }
      };
      walk(auth.moduleTree);
      if (!allowed.has(to.path)) {
        return { path: '/welcome' };
      }
    }
  }
  return true;
});

router.afterEach((to) => {
  const auth = useAuthStore();
  document.title = to.meta.title
    ? `${to.meta.title} - ${auth.systemName}`
    : auth.systemName;
  // antd 的 Modal/Drawer 偶发不清理 body 滚动锁，切页后整页滚不动；此处兜底复位
  if (document.body.style.overflow) document.body.style.overflow = '';
});

export default router;

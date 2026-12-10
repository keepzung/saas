<template>
  <a-layout class="layout">
    <a-layout-sider
      v-if="!isMobile"
      v-model:collapsed="collapsed"
      collapsible
      :trigger="null"
      theme="light"
      :width="siderWidth"
      :collapsed-width="60"
      class="sider"
    >
      <SideNav
        v-model:selectedKeys="selectedKeys"
        v-model:openKeys="openKeys"
        :collapsed="collapsed"
        :categories="categories"
        :theme="theme"
        :system-name="auth.systemName"
        @menu-click="onMenuClick"
        @logo-click="router.push('/welcome')"
      />
      <div
        v-if="!collapsed"
        class="sider-resize-handle"
        title="拖拽调整侧栏宽度"
        @mousedown="onResizeStart"
      ></div>
    </a-layout-sider>

    <a-layout>
      <a-layout-header class="header">
        <div class="header-left">
          <menu-fold-outlined
            v-if="!isMobile && !collapsed"
            class="trigger"
            @click="collapsed = true"
          />
          <menu-unfold-outlined v-else class="trigger" @click="onTriggerClick" />
          <a-breadcrumb>
            <a-breadcrumb-item v-if="!isMobile">
              <router-link to="/welcome">{{ auth.systemName }}</router-link>
            </a-breadcrumb-item>
            <a-breadcrumb-item v-for="item in displayBreadcrumbs" :key="item">
              {{ item }}
            </a-breadcrumb-item>
          </a-breadcrumb>
        </div>

        <a-dropdown>
          <div class="user-info">
            <a-avatar style="background-color: #3456e6">
              {{ avatarText }}
            </a-avatar>
            <span class="user-name">{{ auth.user?.nickname || '未登录' }}</span>
            <DownOutlined />
          </div>
          <template #overlay>
            <a-menu @click="onUserMenuClick">
              <a-menu-item key="switch">
                <SwapOutlined />
                切换工作系统
              </a-menu-item>
              <a-menu-item key="logout">
                <LogoutOutlined />
                退出登录
              </a-menu-item>
            </a-menu>
          </template>
        </a-dropdown>
      </a-layout-header>

      <!-- 顶部工作区 Tab（东风奕境/格力：智能内容工厂Pro | KOX运营管理中心 | 内容创作任务） -->
      <div v-if="visibleWorkspaceTabs" class="workspace-tabbar" :class="{ 'is-mobile': isMobile }">
        <button
          v-for="t in visibleWorkspaceTabs"
          :key="t.key"
          type="button"
          class="workspace-tab"
          :class="{ active: activeTabKey === t.key }"
          @click="router.push(t.path)"
        >
          {{ t.name }}
        </button>
        <span
          v-if="activeTabKey === 'factory' && factoryQuota"
          class="wt-quota"
          title="算力用于 AI 生成内容，1 篇 = 1 算力"
        >
          <ThunderboltOutlined /> 可用算力 {{ factoryQuota.available.toLocaleString() }}
        </span>
      </div>

      <a-layout-content class="content">
        <router-view />
      </a-layout-content>
    </a-layout>

    <!-- 手机端侧栏抽屉 -->
    <a-drawer
      v-model:open="mobileMenuOpen"
      root-class-name="mobile-menu-drawer"
      placement="left"
      :width="282"
      :closable="false"
      :body-style="{ padding: '0' }"
      :header-style="{ display: 'none' }"
    >
      <SideNav
        v-model:selectedKeys="selectedKeys"
        v-model:openKeys="openKeys"
        :collapsed="false"
        :categories="categories"
        :theme="theme"
        :system-name="auth.systemName"
        @menu-click="onMenuClick"
        @logo-click="router.push('/welcome')"
      />
    </a-drawer>

    <a-drawer
      v-model:open="switchOpen"
      class="main-company-drawer"
      placement="right"
      :width="switchDrawerWidth"
      :closable="false"
      :mask-style="{ background: 'rgba(15,23,42,0.28)' }"
      :body-style="{ padding: '0', overflow: 'hidden' }"
    >
      <div class="drawer-shell">
        <div class="drawer-header">
          <div>
            <div class="drawer-title">切换工作系统</div>
          </div>
          <button class="drawer-close" type="button" @click="switchOpen = false">
            <CloseOutlined />
          </button>
        </div>
        <div class="drawer-body">
          <div class="switch-warning">
            <InfoCircleOutlined />
            <span>确认后会退出当前工作系统，并重新登录至所选系统。</span>
          </div>
          <a-spin v-if="switchLoading" class="drawer-loading" tip="正在加载工作系统..." />
          <div v-else-if="switchCompanies.length" class="company-list">
            <button
              v-for="c in switchCompanies"
              :key="c.main_company_id"
              type="button"
              class="company-card"
              :class="{
                selected: switchSelected === c.main_company_id,
                current: c.main_company_id === auth.currentBrandId,
              }"
              @click="switchSelected = c.main_company_id"
            >
<span
                  class="main-company-avatar"
                  :class="{ 'is-logo': brandTheme(c.main_company_id)?.logo }"
                >
                  <img
                    v-if="brandTheme(c.main_company_id)?.logo"
                    class="company-card-logo"
                    :src="brandTheme(c.main_company_id).logo"
                    :alt="brandTheme(c.main_company_id).short"
                  />
                  <template v-else>
                    {{ (c.company_name || '工').charAt(0) }}
                  </template>
                </span>
              <span class="main-company-body">
                <span class="main-company-name">{{ c.company_name }}</span>
                <span class="main-company-meta">
                  {{ c.admin_flag_text || (c.admin_flag === 1 ? '管理员' : '用户')
                  }}{{ c.nickname_text ? ` · ${c.nickname_text}` : '' }}
                </span>
              </span>
              <span
                v-if="c.main_company_id === auth.currentBrandId"
                class="current-tag"
              >
                当前
              </span>
              <CheckOutlined
                v-if="switchSelected === c.main_company_id"
                class="main-company-check"
              />
            </button>
          </div>
          <a-empty v-else class="drawer-empty" description="暂无可用工作系统" />
        </div>
        <div class="drawer-footer">
          <a-button @click="switchOpen = false">取消</a-button>
          <a-button
            type="primary"
            :loading="switching"
            :disabled="!switchSelected || switchSelected === auth.currentBrandId"
            @click="doSwitch"
          >
            确认切换
          </a-button>
        </div>
      </div>
    </a-drawer>
  </a-layout>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { message } from 'ant-design-vue';
import {
  DownOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  SwapOutlined,
  CheckOutlined,
  CloseOutlined,
  InfoCircleOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons-vue';
import { useAuthStore } from '../stores/auth';
import { getCompaniesByUserId } from '../api/auth';
import { getQuota } from '../api/contentpro';
import { brandTheme, BRAND_HIDDEN_MENUS, BRAND_MENU_NAME_OVERRIDES, BRAND_WORKSPACE_TABS } from '../config/brands';
import { useBreakpoint } from '../composables/useBreakpoint';
import SideNav from '../components/SideNav.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const { isMobile } = useBreakpoint();

const collapsed = ref(false);
const selectedKeys = ref([route.path]);
const openKeys = ref([]);
const mobileMenuOpen = ref(false);

function onTriggerClick() {
  if (isMobile.value) {
    mobileMenuOpen.value = true;
  } else {
    collapsed.value = false;
  }
}

const switchDrawerWidth = computed(() => (isMobile.value ? '100%' : 600));

// 侧栏宽度可拖拽调整（180–300px，持久化）
const SIDEBAR_MIN = 180;
const SIDEBAR_MAX = 300;
const savedWidth = Number(localStorage.getItem('sidebar_width'));
const siderWidth = ref(savedWidth >= SIDEBAR_MIN && savedWidth <= SIDEBAR_MAX ? savedWidth : 200);
let resizing = false;
function onResizeStart() {
  resizing = true;
  document.body.style.cursor = 'col-resize';
  document.body.style.userSelect = 'none';
}
function onResizeMove(e) {
  if (!resizing) return;
  siderWidth.value = Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(e.clientX)));
}
function onResizeEnd() {
  if (!resizing) return;
  resizing = false;
  document.body.style.cursor = '';
  document.body.style.userSelect = '';
  localStorage.setItem('sidebar_width', String(siderWidth.value));
}
window.addEventListener('mousemove', onResizeMove);
window.addEventListener('mouseup', onResizeEnd);
onBeforeUnmount(() => {
  window.removeEventListener('mousemove', onResizeMove);
  window.removeEventListener('mouseup', onResizeEnd);
});

const theme = computed(() => brandTheme(auth.currentBrandId));

// 顶部工作区 Tab（仅东风奕境/格力），按路由前缀推导激活态
const workspaceTabs = computed(() => BRAND_WORKSPACE_TABS[auth.currentBrandId] ?? null);
// 按权限过滤 Tab：前缀下没有任何可见页面的 Tab 直接隐藏（如员工无 KOX 页面则不显示 KOX 运营管理中心）
const visibleWorkspaceTabs = computed(() => {
  const tabs = workspaceTabs.value;
  if (!tabs) return null;
  const paths = [];
  for (const cat of auth.moduleTree) {
    for (const g of cat.children ?? []) {
      if (g.path) paths.push(g.path);
      for (const f of g.children ?? []) if (f.path) paths.push(f.path);
    }
  }
  // moduleTree 为空 = 全量权限用户（超管），不做隐藏
  if (!paths.length) return tabs;
  const filtered = tabs.filter((t) => paths.some((p) => p.startsWith(t.prefix)));
  return filtered.length ? filtered : tabs;
});

// 内容工厂算力徽章（quota-refresh 事件由生成页面触发刷新）
const factoryQuota = ref(null);
const loadFactoryQuota = async () => {
  if (!BRAND_WORKSPACE_TABS[auth.currentBrandId]) {
    factoryQuota.value = null;
    return;
  }
  try {
    const res = await getQuota({ brandId: auth.currentBrandId });
    factoryQuota.value = res;
  } catch {
    factoryQuota.value = null;
  }
};
watch([workspaceTabs, () => auth.currentBrandId], loadFactoryQuota, { immediate: true });
window.addEventListener('quota-refresh', loadFactoryQuota);
const activeTabKey = computed(() => {
  if (!workspaceTabs.value) return null;
  const path = route.path;
  const hit = workspaceTabs.value.find((t) => path.startsWith(t.prefix));
  // 非业务路由（/dashboard 等）回退首个 Tab；多 Tab 工作区首 Tab 即 kox，行为不变，
  // 单 Tab 工作区（乐允 12）回退 factory，侧栏不因路由落在工厂前缀外而清空
  return hit?.key ?? workspaceTabs.value[0].key;
});

// 内容工厂Pro / 内容创作任务 菜单在模块树中的位置约定
// 注意：companymodulelist 返回的分组节点把 key 塞在 id 字段（无 key 字段），两者都兼容
const isFactoryCat = (cat) => (cat.key ?? cat.id) === 'm_factory';
const isHotspotCat = (cat) => (cat.key ?? cat.id) === 'm_hotspot';
const isTaskGroup = (g) => g.name === '内容创作任务';

const categories = computed(() => {
  const hidden = BRAND_HIDDEN_MENUS[auth.currentBrandId];
  const renames = BRAND_MENU_NAME_OVERRIDES[auth.currentBrandId];
  const renameLeaf = (f) => (renames && renames[f.name] ? { ...f, name: renames[f.name] } : f);
  let tree = auth.moduleTree;
  // 顶部 Tab 工作区：侧栏菜单按激活 Tab 切换
  if (workspaceTabs.value) {
    if (activeTabKey.value === 'factory') {
      tree = tree.filter((cat) => isFactoryCat(cat));
    } else if (activeTabKey.value === 'hotspot') {
      tree = tree.filter((cat) => isHotspotCat(cat));
    } else if (activeTabKey.value === 'task') {
      tree = tree
        .map((cat) => ({
          ...cat,
          children: (cat.children ?? []).filter(isTaskGroup),
        }))
        .filter((cat) => (cat.children ?? []).length > 0);
    } else {
      // 工作区若有独立灵感引擎 Tab（MKT），灵感引擎不在此 Tab 侧栏重复显示
      const hasHotspotTab = workspaceTabs.value.some((t) => t.key === 'hotspot');
      tree = tree
        .map((cat) => ({
          ...cat,
          children: (cat.children ?? []).filter((g) => !isTaskGroup(g)),
        }))
        .filter(
          (cat) =>
            !isFactoryCat(cat) &&
            !(hasHotspotTab && isHotspotCat(cat)) &&
            (cat.children ?? []).length > 0,
        );
    }
  }
  if (!hidden || hidden.length === 0) {
    if (!renames) return tree;
    return tree.map((cat) => ({
      ...cat,
      children: (cat.children ?? []).map((g) => ({
        ...g,
        children: (g.children ?? []).map(renameLeaf),
      })),
    }));
  }
  return tree
    .map((cat) => ({
      ...cat,
      children: (cat.children ?? [])
        .map((g) => {
          const hit = hidden.includes(g.name);
          if (hit) return null;
          if (!g.children?.length) return g;
          const children = g.children.filter((f) => !hidden.includes(f.name)).map(renameLeaf);
          if (!children.length) return null;
          return { ...g, children };
        })
        .filter(Boolean),
    }))
    .filter((cat) => (cat.children ?? []).length > 0 && !hidden.includes(cat.name));
});

const avatarText = computed(() => {
  const name = auth.user?.nickname || '?';
  return name.slice(0, 1);
});

const breadcrumbs = computed(() => {
  const renames = BRAND_MENU_NAME_OVERRIDES[auth.currentBrandId];
  const crumbs = [];
  for (const cat of auth.moduleTree) {
    for (const group of cat.children ?? []) {
      for (const feature of group.children ?? []) {
        if (feature.path === route.path) {
          crumbs.push(
            cat.name,
            group.name,
            renames && renames[feature.name] ? renames[feature.name] : feature.name,
          );
          return crumbs;
        }
      }
    }
  }
  crumbs.push(route.meta?.title ?? '');
  return crumbs;
});

const displayBreadcrumbs = computed(() =>
  isMobile.value ? breadcrumbs.value.slice(-1) : breadcrumbs.value,
);

watch(
  () => route.path,
  (path) => {
    selectedKeys.value = [path];
    mobileMenuOpen.value = false;
    for (const cat of auth.moduleTree) {
      for (const group of cat.children ?? []) {
        for (const feature of group.children ?? []) {
          if (feature.path === path) {
            openKeys.value = [cat.id, group.id];
          }
        }
      }
    }
  },
  { immediate: true },
);

function onMenuClick({ key }) {
  if (String(key).startsWith('/')) {
    router.push(String(key));
  }
}

function onUserMenuClick({ key }) {
  if (key === 'logout') {
    auth.logout();
    message.success('已退出登录');
    router.push('/login');
  } else if (key === 'switch') {
    openSwitch();
  }
}

const switchOpen = ref(false);
const switchLoading = ref(false);
const switchCompanies = ref([]);
const switchSelected = ref(null);
const switching = ref(false);

async function openSwitch() {
  switchSelected.value = null;
  switchOpen.value = true;
  const userId = auth.user?.user_id || auth.user?.id;
  if (!userId) return;
  switchLoading.value = true;
  try {
    switchCompanies.value = await getCompaniesByUserId(userId);
  } catch (e) {
    console.error('加载工作系统列表失败:', e);
    switchCompanies.value = [];
  } finally {
    switchLoading.value = false;
  }
}

async function doSwitch() {
  const brandId = Number(switchSelected.value);
  if (!brandId || brandId === auth.currentBrandId) return;

  const rememberedUser = localStorage.getItem('remembered_username');
  const rememberedPassword = localStorage.getItem('remembered_password');
  if (!rememberedUser || !rememberedPassword) {
    message.warning('切换工作系统需要重新登录');
    auth.logout();
    router.push('/login');
    return;
  }

  switching.value = true;
  try {
    await auth.login(rememberedUser, rememberedPassword, brandId);
    auth.setCurrentBrand(brandId);
    auth.initialized = false;
    await auth.initWorkspace();
    switchOpen.value = false;
    const target = switchCompanies.value.find(
      (c) => Number(c.main_company_id) === brandId,
    );
    message.success(`已切换至工作系统：${target?.company_name || ''}`);
    router.replace('/welcome');
  } catch (e) {
    message.error(e.message || '切换工作系统失败，请重新登录');
    auth.logout();
    router.push('/login');
  } finally {
    switching.value = false;
  }
}

onMounted(async () => {
  if (!auth.initialized) {
    try {
      await auth.initWorkspace();
    } catch {
      /* 错误由拦截器处理 */
    }
  }
});
</script>

<style scoped>
.layout {
  height: 100vh;
}

.sider {
  background: var(--sidebar-bg);
  border-right: 1px solid var(--color-border);
}

.sider-resize-handle {
  position: absolute;
  right: 0;
  top: 0;
  bottom: 0;
  width: 5px;
  cursor: col-resize;
  z-index: 60;
  transition: background 0.15s;
}

.sider-resize-handle:hover {
  background: rgba(82, 116, 246, 0.45);
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: #fff;
  padding: 0 20px 0 0;
  height: var(--header-height);
  line-height: var(--header-height);
  border-bottom: 1px solid var(--color-border);
}

.header-left {
  display: flex;
  align-items: center;
  gap: 12px;
}

.trigger {
  font-size: 17px;
  padding: 0 14px;
  cursor: pointer;
  transition: color 0.2s;
}

.trigger:hover {
  color: var(--color-primary);
}

@media (max-width: 767px) {
  .header {
    padding-right: 8px;
  }

  .header-left {
    gap: 4px;
    flex: 1;
    min-width: 0;
    overflow: hidden;
  }

  .header-left :deep(.ant-breadcrumb) {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }

  .trigger {
    padding: 0 10px;
  }

  .user-info {
    padding: 4px 6px;
    flex-shrink: 0;
  }

  .user-name {
    max-width: 72px;
  }
}

.user-info {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  padding: 4px 8px;
  border-radius: var(--radius-control);
  transition: background 0.2s;
}

.user-info:hover {
  background: var(--color-border-secondary);
}

.user-name {
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
}

.workspace-tabbar {
  display: flex;
  align-items: stretch;
  gap: 8px;
  height: 48px;
  min-height: 48px;
  padding: 0 24px;
  background: #fff;
  border-bottom: 1px solid var(--color-border);
  overflow-x: auto;
  scrollbar-width: none;
}

.workspace-tabbar::-webkit-scrollbar {
  display: none;
}

.workspace-tab {
  position: relative;
  padding: 0 6px;
  margin-right: 18px;
  border: none;
  background: none;
  color: #475569;
  font-size: 15px;
  cursor: pointer;
  white-space: nowrap;
  transition: color 0.2s;
}

.workspace-tab:hover {
  color: var(--color-primary);
}

.workspace-tab.active {
  color: var(--color-primary);
  font-weight: 600;
}

.wt-quota {
  margin-left: auto;
  align-self: center;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 13px;
  font-weight: 600;
  color: #d97706;
  background: #fff7e6;
  border: 1px solid #ffe1b3;
  border-radius: 999px;
  padding: 3px 12px;
  white-space: nowrap;
  cursor: default;
}

.workspace-tab.active::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 3px;
  border-radius: 3px 3px 0 0;
  background: var(--color-primary);
}

.workspace-tabbar.is-mobile {
  padding: 0 12px;
  gap: 4px;
}

.workspace-tabbar.is-mobile .workspace-tab {
  margin-right: 8px;
  font-size: 14px;
}

.content {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  /* auto 而非 hidden：子页面超长时在内容区直接滚动，不依赖
     height:100% 的 flex 链路（老内核解析不了时 hidden 会把内容裁死不能滚） */
  overflow: auto;
  background: var(--color-bg-layout);
}

.drawer-shell {
  position: relative;
  height: 100%;
  display: flex;
  flex-direction: column;
  background-color: #fff;
  background-image: radial-gradient(
    110% 38% at 50% 0%,
    #dbeafe80,
    #eae8fc38 46%,
    #fff0 80%
  );
}

.drawer-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 24px 28px 18px;
  border-bottom: 1px solid rgba(226, 232, 240, 0.72);
}

.drawer-title {
  color: #1e293b;
  font-size: 20px;
  font-weight: 700;
  line-height: 1.3;
}

.drawer-close {
  width: 32px;
  height: 32px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: #ffffffb8;
  color: #64748b;
  cursor: pointer;
  transition: all 0.2s;
  display: flex;
  align-items: center;
  justify-content: center;
}

.drawer-close:hover {
  border-color: #cbd5e1;
  background: #fff;
  color: #1e293b;
}

.drawer-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 20px 28px 24px;
}

.switch-warning {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 16px;
  padding: 12px 14px;
  border: 1px solid rgba(80, 135, 236, 0.22);
  border-radius: 12px;
  background: #eff6ffc2;
  color: #475569;
  font-size: 13px;
  line-height: 1.6;
}

.switch-warning :deep(.anticon) {
  color: #5087ec;
  flex: 0 0 auto;
}

.drawer-loading,
.drawer-empty {
  margin-top: 120px;
}

.company-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.company-card {
  display: flex;
  align-items: center;
  width: 100%;
  gap: 12px;
  padding: 14px;
  border: 1px solid rgba(0, 0, 0, 0.06);
  border-radius: 12px;
  background: #ffffffdb;
  box-shadow: 0 3px 10px #00000005;
  cursor: pointer;
  text-align: left;
  transition: all 0.18s;
}

.company-card:hover {
  border-color: #5087ec4d;
  background: #fafcff;
  box-shadow: 0 8px 18px #5087ec12;
}

.company-card.selected {
  border-color: #5087ec;
  background: linear-gradient(180deg, #eff6fffa, #ffffffeb);
}

.main-company-avatar {
    width: 42px;
    height: 42px;
    background: #eaf1ff;
    border-radius: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #3b82f6;
    font-size: 18px;
    font-weight: 700;
    flex: 0 0 auto;
  }

  .main-company-avatar.is-logo {
    width: auto;
    min-width: 42px;
    padding: 0 12px;
  }

  .company-card-logo {
    height: 20px;
    width: auto;
    object-fit: contain;
    display: block;
  }

.main-company-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  line-height: 1.3;
}

.main-company-name {
  overflow: hidden;
  color: #1f2937;
  font-size: 15px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.main-company-meta {
  margin-top: 3px;
  overflow: hidden;
  color: #9ca3af;
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.current-tag {
  flex: 0 0 auto;
  padding: 2px 8px;
  border-radius: 999px;
  background: #eef2ff;
  color: #5087ec;
  font-size: 12px;
  font-weight: 600;
}

.main-company-check {
  color: #5087ec;
  font-size: 14px;
  flex: 0 0 auto;
}

.drawer-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 16px 28px;
  border-top: 1px solid rgba(226, 232, 240, 0.86);
  background: #ffffffeb;
}
</style>

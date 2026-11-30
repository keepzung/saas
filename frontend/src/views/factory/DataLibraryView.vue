<template>
  <PageWrapper title="资料库">
    <div class="lib-layout">
      <!-- 左侧产品树 -->
      <div class="tree-card">
        <div class="tree-title">产品/服务资料库</div>
        <a-tree
          v-if="treeNodes.length"
          v-model:expandedKeys="expandedKeys"
          v-model:selectedKeys="selectedKeys"
          :tree-data="treeNodes"
          :field-names="{ children: 'children', title: 'title', key: 'key' }"
          block-node
          @select="onSelect"
        />
        <a-empty v-else :image="Empty.PRESENTED_IMAGE_SIMPLE" description="暂无产品树" />
        <div class="tree-footer">
          <div class="tree-actions">
            <a-button size="small" type="dashed" @click="openAdd('series')">+ 产品线</a-button>
            <a-button size="small" type="dashed" @click="openAdd('product')">+ 产品</a-button>
          </div>
          <span class="tree-hint">在左侧产品树中选择一个产品，开始配置资料</span>
        </div>
      </div>

      <!-- 右侧内容 -->
      <div class="lib-main">
        <template v-if="selectedProduct">
          <div class="product-head">
            <span class="product-name">{{ selectedProduct.display_name ?? selectedProduct.name }}</span>
            <a-tag color="blue">{{ typeLabel(selectedProduct.type) }}</a-tag>
            <a-button size="small" type="link" @click="openInfoEdit">编辑信息</a-button>
            <a-popconfirm title="确定删除该产品节点？" @confirm="confirmDelete" ok-text="删除" cancel-text="取消">
              <a-button size="small" type="link" danger>删除</a-button>
            </a-popconfirm>
          </div>
          <div class="product-desc" :class="{ empty: !selectedProduct.description }">
            {{ selectedProduct.description || '暂无产品描述，点「编辑信息」录入' }}
          </div>
          <div class="info-block" v-for="sec in sections" :key="sec.key">
            <div class="info-head">
              <span class="info-title">{{ sec.label }}</span>
              <a-button
                v-if="editing !== sec.key"
                type="link"
                size="small"
                @click="startEdit(sec.key)"
              >编辑</a-button>
            </div>
            <a-textarea
              v-if="editing === sec.key"
              v-model:value="draft"
              :rows="sec.rows"
              placeholder="沉淀 AI 写作所需的知识库，供生成文章时引用"
            />
            <div v-else class="info-body" :class="{ empty: !sec.value }">
              {{ sec.value || '暂未配置，点击「编辑」录入' }}
            </div>
            <div v-if="editing === sec.key" class="info-actions">
              <a-button size="small" @click="editing = null">取消</a-button>
              <a-button type="primary" size="small" :loading="saving" @click="save">保存</a-button>
            </div>
          </div>
        </template>

        <template v-else>
          <div class="empty-hero">
            <FolderOpenOutlined class="hero-icon" />
            <div class="hero-title">产品/服务资料库</div>
            <div class="hero-sub">配置产品基础信息、产品素材，沉淀 AI 写作所需的产品知识</div>
            <div class="hero-cards">
              <div class="hero-card">
                <ProfileOutlined />
                <div>
                  <div class="hc-title">产品基础信息</div>
                  <div class="hc-desc">录入规格参数、销售政策、常见问答，作为 AI 写作的产品知识库</div>
                </div>
              </div>
              <div class="hero-card" @click="goMaterial">
                <PictureOutlined />
                <div>
                  <div class="hc-title">产品素材库</div>
                  <div class="hc-desc">上传和管理产品图片素材，支持标签/套图分类与取用限额</div>
                </div>
              </div>
              <div class="hero-card">
                <ApartmentOutlined />
                <div>
                  <div class="hc-title">三级架构管理</div>
                  <div class="hc-desc">品牌 → 产品线 → 产品，层级清晰，便于多产品统一维护</div>
                </div>
              </div>
            </div>
            <div class="hero-hint">← 在左侧产品树中选择一个产品，开始配置资料</div>
          </div>
        </template>
      </div>
    </div>
    <a-modal
      v-model:open="addOpen"
      :title="addKind === 'series' ? '新增产品线' : '新增产品'"
      :confirm-loading="addSaving"
      @ok="confirmAdd"
    >
      <div class="add-parent-line" v-if="addKind === 'series'">上级：{{ addParentLabelFallback }}（品牌）</div>
      <div class="add-parent-line" v-else>
        上级产品线：
        <a-select
          v-model:value="addParentId"
          style="width: 100%"
          placeholder="选择产品线"
          :options="parentOptions"
        />
      </div>
      <a-input
        v-model:value="addName"
        placeholder="输入产品名称"
        :maxlength="60"
        @press-enter="confirmAdd"
      />
    </a-modal>
    <a-modal v-model:open="infoOpen" title="编辑产品信息" :confirm-loading="infoSaving" @ok="confirmInfoEdit">
      <div style="margin-bottom: 8px; color: #64748b; font-size: 13px">产品名称</div>
      <a-input v-model:value="infoName" :maxlength="50" />
      <div style="margin: 12px 0 8px; color: #64748b; font-size: 13px">产品描述</div>
      <a-textarea v-model:value="infoDesc" :rows="4" placeholder="产品描述（展示用，也会被 AI 写作引用）" />
    </a-modal>
  </PageWrapper>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { message, Empty } from 'ant-design-vue';
import {
  FolderOpenOutlined,
  ProfileOutlined,
  PictureOutlined,
  ApartmentOutlined,
} from '@ant-design/icons-vue';
import PageWrapper from '../../components/PageWrapper.vue';
import { useAuthStore } from '../../stores/auth';
import { createProduct, deleteProduct, getProducts, updateProduct } from '../../api/content';

const auth = useAuthStore();
const brandId = computed(() => auth.currentBrandId ?? 1);

const treeNodes = ref([]);
const expandedKeys = ref([]);
const selectedKeys = ref([]);
const selectedProduct = ref(null);
const editing = ref(null);
const draft = ref('');
const saving = ref(false);

const sections = computed(() => {
  const bi = selectedProduct.value?.basic_info ?? {};
  return [
    { key: 'knowledge', label: '产品知识', rows: 8, value: selectedProduct.value?.knowledge ?? bi.knowledge },
    { key: 'salesPolicy', label: '销售政策', rows: 5, value: bi.sales_policy },
    { key: 'faq', label: '常见问答 FAQ', rows: 5, value: bi.faq },
  ];
});

const typeLabel = (t) =>
  ({ brand: '品牌', series: '产品线', product: '产品', category: '品类' }[t] ?? t);

const toNodes = (nodes) =>
  (nodes ?? []).map((n) => ({
    key: n.id,
    title: n.display_name ?? n.name,
    raw: n,
    children: toNodes(n.children),
  }));

const loadTree = async () => {
  const data = await getProducts({ brandId: brandId.value });
  treeNodes.value = toNodes(data ?? []);
  expandedKeys.value = treeNodes.value.flatMap((n) => [n.key, ...(n.children ?? []).map((c) => c.key)]);
};

const addOpen = ref(false);
const addName = ref('');
const addSaving = ref(false);
const addKind = ref('product');
const addParentId = ref(null);
const addParentLabelFallback = ref('');

const findRootRaw = () => {
  for (const n of treeNodes.value ?? []) {
    const t = n.raw?.type ?? n.raw?.configType;
    if (t === 'brand' || n.raw?.parentId == null) return n.raw;
  }
  return (treeNodes.value ?? [])[0]?.raw ?? null;
};

const findRawByPredicate = (pred) => {
  const walk = (nodes) => {
    for (const n of nodes ?? []) {
      if (pred(n.raw)) return n.raw;
      const hit = walk(n.children);
      if (hit) return hit;
    }
    return null;
  };
  return walk(treeNodes.value);
};

const seriesOptions = computed(() => {
  const walk = (nodes, out = []) => {
    for (const n of nodes ?? []) {
      const t = n.raw?.type ?? n.raw?.configType;
      if (t === 'series') out.push({ label: n.raw?.display_name ?? n.raw?.name, value: n.raw?.id });
      walk(n.children, out);
    }
    return out;
  };
  return walk(treeNodes.value);
});

const brandRoot = computed(() => findRootRaw());

// 新增产品的上级可选：产品线 + 品牌根（无产品线的树允许产品直接挂品牌下，2026-11-30 乐允区实测空下拉）
const parentOptions = computed(() => {
  const opts = [...seriesOptions.value];
  const root = brandRoot.value;
  if (root) opts.push({ label: `${root.display_name ?? root.name}（品牌）`, value: root.id });
  return opts;
});

const openAdd = (kind) => {
  addKind.value = kind;
  const sel = selectedProduct.value;
  const selType = sel?.type ?? sel?.configType ?? null;
  if (kind === 'series') {
    addParentId.value = brandRoot.value?.id ?? null;
    addParentLabelFallback.value = brandRoot.value?.display_name ?? brandRoot.value?.name ?? '品牌';
    addName.value = '';
    addOpen.value = true;
    return;
  }
  let pid = null;
  if (selType === 'series') pid = sel.id;
  else if (selType === 'product') pid = sel.parentId;
  if (pid == null) pid = seriesOptions.value[0]?.value ?? brandRoot.value?.id ?? null;
  addParentId.value = pid;
  addName.value = '';
  addOpen.value = true;
};

const confirmAdd = async () => {
  const name = addName.value.trim();
  if (!name) { message.warning('请输入产品名称'); return; }
  const isSeries = addKind.value === 'series';
  const parentId = isSeries ? (brandRoot.value?.id ?? null) : addParentId.value;
  if (parentId == null) { message.error('未找到上级节点'); return; }
  addSaving.value = true;
  try {
    await createProduct({ name, parentId, configType: isSeries ? 'series' : 'product' }, brandId.value);
    message.success('已新增');
    addOpen.value = false;
    addName.value = '';
    await loadTree();
    const newNode = findRawByPredicate((r) => r.name === name && r.parentId === parentId);
    if (newNode) {
      selectedKeys.value = [newNode.id];
      selectedProduct.value = newNode;
    }
    expandedKeys.value = (treeNodes.value ?? []).flatMap((n) => [n.key, ...(n.children ?? []).map((c) => c.key)]);
  } catch (e) {
    const status = e?.response?.status;
    message.error(e?.response?.data?.msg ?? `新增失败${status ? `（HTTP ${status}）` : ''}${e?.message && !e?.response ? `：${e.message}` : ''}`);
  } finally {
    addSaving.value = false;
  }
};

const infoOpen = ref(false);
const infoName = ref('');
const infoDesc = ref('');
const infoSaving = ref(false);

const openInfoEdit = () => {
  infoName.value = selectedProduct.value?.name ?? '';
  infoDesc.value = selectedProduct.value?.description ?? '';
  infoOpen.value = true;
};

const confirmInfoEdit = async () => {
  const id = selectedProduct.value?.id;
  const name = infoName.value.trim();
  if (!id) return;
  if (!name) { message.warning('请输入产品名称'); return; }
  infoSaving.value = true;
  try {
    await updateProduct(id, { name, description: infoDesc.value });
    message.success('已保存');
    infoOpen.value = false;
    await loadTree();
    const node = findRawByPredicate((r) => r.id === id);
    if (node) {
      selectedKeys.value = [node.id];
      selectedProduct.value = node;
    }
  } catch (e) {
    const status = e?.response?.status;
    message.error(e?.response?.data?.msg ?? `保存失败${status ? `（HTTP ${status}）` : ''}`);
  } finally {
    infoSaving.value = false;
  }
};

const confirmDelete = async () => {
  const id = selectedProduct.value?.id;
  if (id == null) return;
  try {
    await deleteProduct(id);
    message.success('已删除');
    selectedProduct.value = null;
    selectedKeys.value = [];
    await loadTree();
  } catch (e) {
    message.error(e?.response?.data?.msg ?? '删除失败');
  }
};

const onSelect = (keys, { node }) => {
  if (!keys.length) return;
  selectedProduct.value = node.raw;
  editing.value = null;
};

const startEdit = (key) => {
  editing.value = key;
  const bi = selectedProduct.value?.basic_info ?? {};
  draft.value =
    key === 'knowledge'
      ? selectedProduct.value?.knowledge ?? bi.knowledge ?? ''
      : key === 'salesPolicy'
        ? bi.sales_policy ?? ''
        : bi.faq ?? '';
};

const save = async () => {
  saving.value = true;
  try {
    const payload = { name: selectedProduct.value.name };
    payload[editing.value] = draft.value;
    await updateProduct(selectedProduct.value.id, payload);
    if (editing.value === 'knowledge') selectedProduct.value.knowledge = draft.value;
    if (editing.value === 'salesPolicy') {
      selectedProduct.value.basic_info = { ...(selectedProduct.value.basic_info ?? {}), sales_policy: draft.value };
    }
    if (editing.value === 'faq') {
      selectedProduct.value.basic_info = { ...(selectedProduct.value.basic_info ?? {}), faq: draft.value };
    }
    editing.value = null;
    message.success('已保存');
  } catch (e) {
    message.error(e?.response?.data?.msg ?? '保存失败');
  } finally {
    saving.value = false;
  }
};

const goMaterial = () => {}; // 入口由侧栏切换，保留卡位

onMounted(loadTree);
</script>

<style scoped>
.lib-layout {
  display: flex;
  gap: 16px;
  padding: 16px 20px;
  align-items: stretch;
  min-height: 0;
  flex: 1;
}

.tree-card {
  width: 300px;
  flex: 0 0 300px;
  background: #fff;
  border-radius: 16px;
  padding: 18px 14px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
  display: flex;
  flex-direction: column;
  max-height: calc(100vh - 200px);
  overflow: auto;
}

.tree-title {
  font-size: 17px;
  font-style: italic;
  font-weight: 700;
  color: #1e293b;
  margin-bottom: 12px;
}

.tree-footer {
  margin-top: auto;
  padding-top: 12px;
}

.tree-actions {
  display: flex;
  gap: 8px;
  margin-bottom: 8px;
}

.add-parent-line {
  color: #64748b;
  font-size: 13px;
  margin-bottom: 8px;
}

.product-desc {
  color: #475569;
  font-size: 13px;
  line-height: 1.6;
  margin: 6px 0 4px;
  white-space: pre-wrap;
}

.product-desc.empty {
  color: #94a3b8;
}

.tree-hint {
  color: #94a3b8;
  font-size: 12px;
}

.lib-main {
  flex: 1;
  min-width: 0;
  background: #fff;
  border-radius: 16px;
  padding: 24px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
  overflow: auto;
  max-height: calc(100vh - 200px);
}

.product-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 16px;
}

.product-name {
  font-size: 18px;
  font-weight: 700;
  color: #1e293b;
}

.info-block {
  margin-bottom: 18px;
}

.info-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.info-title {
  font-weight: 600;
  color: #334155;
  font-size: 14px;
}

.info-body {
  margin-top: 8px;
  padding: 12px 14px;
  background: #f8fafc;
  border-radius: 10px;
  color: #475569;
  font-size: 13px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}

.info-body.empty {
  color: #94a3b8;
}

.info-actions {
  margin-top: 8px;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.empty-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 40px 20px;
  text-align: center;
}

.hero-icon {
  font-size: 44px;
  color: #3456e6;
}

.hero-title {
  margin-top: 14px;
  font-size: 20px;
  font-weight: 700;
  color: #1e293b;
}

.hero-sub {
  margin-top: 6px;
  color: #64748b;
  font-size: 13px;
}

.hero-cards {
  margin-top: 24px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: min(560px, 100%);
}

.hero-card {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  padding: 14px 16px;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: #fff;
  text-align: left;
  color: #3456e6;
  font-size: 18px;
}

.hc-title {
  font-size: 14px;
  font-weight: 600;
  color: #1e293b;
}

.hc-desc {
  margin-top: 2px;
  font-size: 12.5px;
  color: #94a3b8;
}

.hero-hint {
  margin-top: 24px;
  padding: 8px 18px;
  border-radius: 999px;
  background: #eef4ff;
  color: #3456e6;
  font-size: 13px;
}
</style>

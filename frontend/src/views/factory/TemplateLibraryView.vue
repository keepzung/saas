<template>
  <PageWrapper title="品牌模板库">
    <template #extra>
      <a-button size="small" @click="load"><ReloadOutlined /> 刷新</a-button>
    </template>
    <a-tabs v-model:activeKey="kind" @change="load">
      <a-tab-pane v-for="k in KINDS" :key="k.value" :tab="k.label" />
    </a-tabs>
    <div class="tp-toolbar">
      <a-button type="primary" size="small" @click="openForm()">
        <PlusOutlined /> 新建{{ kindLabel }}模板
      </a-button>
      <span class="tp-hint">模板启用后自动注入内容生成与私信对话</span>
    </div>
    <a-table
      :columns="columns"
      :data-source="list"
      row-key="id"
      size="small"
      :pagination="{ pageSize: 10, showSizeChanger: false }"
    >
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'name'">
          <span class="tp-name">{{ record.name }}</span>
          <div class="tp-summary">{{ record.summary }}</div>
        </template>
        <template v-else-if="column.key === 'status'">
          <a-switch size="small" :checked="record.status === 1" @change="(v) => onToggle(record, v)" />
        </template>
        <template v-else-if="column.key === 'ops'">
          <a-space>
            <a-button size="small" type="text" @click="openForm(record)">编辑</a-button>
            <a-button size="small" type="text" danger @click="onDelete(record)">删除</a-button>
          </a-space>
        </template>
      </template>
    </a-table>

    <a-drawer
      v-model:open="formOpen"
      :title="form.id ? `编辑${kindLabel}模板` : `新建${kindLabel}模板`"
      :width="form.kind === 'price_formula' ? 680 : 560"
      destroy-on-close
    >
      <a-form layout="vertical">
        <a-form-item label="模板名称" required>
          <a-input v-model:value="form.name" :maxlength="40" placeholder="如：东风日产品牌话术规范" />
        </a-form-item>
        <a-form-item label="说明">
          <a-textarea v-model:value="form.summary" :rows="2" placeholder="一句话说明这个模板的用途" />
        </a-form-item>

        <!-- 话术规范 -->
        <template v-if="form.kind === 'script_spec'">
          <a-form-item label="语气基调">
            <a-input v-model:value="form.content.tone" placeholder="如：专业热情、口语化、不卑不亢" />
          </a-form-item>
          <a-form-item label="必须做到">
            <a-select v-model:value="form.content.dos" mode="tags" placeholder="回车添加，如：卖点表述与产品库一致" />
          </a-form-item>
          <a-form-item label="禁止出现">
            <a-select v-model:value="form.content.donts" mode="tags" placeholder="回车添加，如：贬低竞品品牌" />
          </a-form-item>
          <a-form-item label="优先用语">
            <a-select v-model:value="form.content.vocabulary" mode="tags" placeholder="回车添加品牌标准用语" />
          </a-form-item>
        </template>

        <!-- 车型内容模板 -->
        <template v-else-if="form.kind === 'vehicle_template'">
          <a-form-item label="适用车系">
            <a-select v-model:value="form.productId" allow-clear placeholder="全部车系通用（可选指定车系）">
              <a-select-option v-for="p in products" :key="p.id" :value="p.id">
                {{ p.displayName || p.name }}
              </a-select-option>
            </a-select>
          </a-form-item>
          <a-form-item label="标题参考句式">
            <a-select v-model:value="form.content.titlePatterns" mode="tags" placeholder="回车添加，如：{车型}到底怎么选" />
          </a-form-item>
          <a-form-item label="内容结构（段落顺序）">
            <div v-for="(s, i) in form.content.sections" :key="i" class="dir-row">
              <a-input v-model:value="s.name" style="width: 140px" placeholder="段落名" />
              <a-input v-model:value="s.requirement" placeholder="写作要求" />
              <a-button type="text" danger @click="form.content.sections.splice(i, 1)"><DeleteOutlined /></a-button>
            </div>
            <a-button size="small" @click="form.content.sections.push({ name: '', requirement: '' })">
              <PlusOutlined /> 添加段落
            </a-button>
          </a-form-item>
          <a-form-item label="行动引导话术">
            <a-input v-model:value="form.content.cta" placeholder="如：想了解的私信我，帮你算落地价" />
          </a-form-item>
        </template>

        <!-- 合规模板 -->
        <template v-else-if="form.kind === 'compliance_template'">
          <a-form-item label="禁用词清单（生成后逐条校验）">
            <a-select v-model:value="form.content.bannedWords" mode="tags" placeholder="回车添加，如：最、第一、绝对" />
          </a-form-item>
          <a-form-item label="发布前必检项">
            <a-select v-model:value="form.content.requiredChecks" mode="tags" placeholder="回车添加检查项" />
          </a-form-item>
        </template>

        <!-- 价格口径 -->
        <template v-else-if="form.kind === 'price_formula'">
          <a-alert type="info" show-icon style="margin-bottom: 16px">
            <template #message>
              启用后自动注入单篇/批量生成与 AI 起草策略：车型公式与固定补贴数字逐字下发；地区补贴按当天日期判活——生效中才注入叠加公式，到期后自动改为「禁止提及」，未开始暂不提；错误写法命中成稿会自动重写并兜底替换。范围规则：标题决定本篇口径——标题聚焦已配置地区才写该地补，标题聚焦其他城市/不提城市只写全国公式，标题与正文范围不符会自动重写并删句兜底。
            </template>
          </a-alert>
          <a-form-item label="一句话口径（可选，置于口径块首）">
            <a-input v-model:value="form.content.intro" placeholder="如：以下补贴均以官方最新政策为准，叠加关系按本口径执行" />
          </a-form-item>
          <a-form-item label="车型算价公式（生成时只注入与当前车型匹配的行）">
            <div v-for="(m, i) in form.content.models" :key="i" class="pf-block">
              <div class="dir-row">
                <a-input v-model:value="m.name" style="width: 150px" placeholder="车型名，如 Model 3" />
                <a-input v-model:value="m.msrp" style="width: 150px" placeholder="起售价，如 23.55w" />
                <a-button type="text" danger @click="form.content.models.splice(i, 1)"><DeleteOutlined /></a-button>
              </div>
              <a-input v-model:value="m.calc" class="pf-line" placeholder="算价公式，如：23.55w - 2w国补 - 1w尾款 = 20.55w 起（未叠加地补）" />
              <a-input v-model:value="m.extra" class="pf-line" placeholder="可再省（可选），如：还能再省 -4k残值抵扣、-800老车主复购减免" />
            </div>
            <a-button size="small" @click="form.content.models.push({ name: '', msrp: '', calc: '', extra: '' })">
              <PlusOutlined /> 添加车型
            </a-button>
          </a-form-item>
          <a-form-item label="固定补贴数字（提到相应补贴必须用此数字）">
            <a-select
              v-model:value="form.content.fixedNumbers"
              mode="tags"
              placeholder="回车添加，如：国补：2w（与置换补贴二选一，一般叠算国补最划算）"
            />
          </a-form-item>
          <a-form-item label="地区补贴（按有效期自动判活）">
            <div v-for="(r, i) in form.content.regions" :key="i" class="pf-block">
              <div class="dir-row">
                <a-input v-model:value="r.name" style="width: 100px" placeholder="地区，如 苏州" />
                <a-input v-model:value="r.amount" style="width: 120px" placeholder="金额，如 至高3k" />
                <a-date-picker v-model:value="r.startDate" value-format="YYYY-MM-DD" style="width: 140px" placeholder="生效日" />
                <a-date-picker v-model:value="r.endDate" value-format="YYYY-MM-DD" style="width: 140px" placeholder="到期日" />
                <a-tag :color="regionState(r) === 'active' ? 'green' : regionState(r) === 'future' ? 'blue' : 'red'">
                  {{ REGION_STATE_TEXT[regionState(r)] }}
                </a-tag>
                <a-button type="text" danger @click="form.content.regions.splice(i, 1)"><DeleteOutlined /></a-button>
              </div>
              <a-textarea
                v-model:value="r.examples"
                :rows="2"
                class="pf-line"
                placeholder="叠加算价示例（每行一条），如：Model 3：23.55w - 2w国补 - 1w尾款 - 3k苏州 = 20.25w 起"
              />
            </div>
            <a-button size="small" @click="form.content.regions.push({ name: '', amount: '', startDate: '', endDate: '', examples: '' })">
              <PlusOutlined /> 添加地区
            </a-button>
          </a-form-item>
          <a-form-item label="错误写法修正（成稿命中即自动重写+兜底替换）">
            <div v-for="(w, i) in form.content.wrongPairs" :key="i" class="dir-row">
              <a-input v-model:value="w.from" style="width: 44%" placeholder="错误写法，如 1.8w国补" />
              <span class="pf-arrow">→</span>
              <a-input v-model:value="w.to" style="width: 44%" placeholder="正确写法，如 2w国补" />
              <a-button type="text" danger @click="form.content.wrongPairs.splice(i, 1)"><DeleteOutlined /></a-button>
            </div>
            <a-button size="small" @click="form.content.wrongPairs.push({ from: '', to: '' })">
              <PlusOutlined /> 添加修正对
            </a-button>
          </a-form-item>
          <a-form-item label="补充说明（可选）">
            <a-textarea v-model:value="form.content.tips" :rows="2" placeholder="如：一般叠算国补公式算最划算；未列出的地区不要写具体地补数字" />
          </a-form-item>
          <a-form-item label="注入预览（AI 实际收到的价格口径块）">
            <a-textarea :value="pricePreview" :rows="10" readonly class="pf-preview" />
          </a-form-item>
        </template>

        <!-- 门店人设模板 -->
        <template v-else>
          <a-form-item label="身份背景">
            <a-input v-model:value="form.content.identity" placeholder="如：从业8年的日产销售顾问，常驻XX店" />
          </a-form-item>
          <a-form-item label="性格特质">
            <a-select v-model:value="form.content.traits" mode="tags" placeholder="回车添加，如：热情、爱聊车" />
          </a-form-item>
          <a-form-item label="专业领域">
            <a-select v-model:value="form.content.expertise" mode="tags" placeholder="回车添加，如：SUV车型、金融方案" />
          </a-form-item>
          <a-form-item label="表达习惯">
            <a-select v-model:value="form.content.expressions" mode="tags" placeholder="回车添加口头禅/自称" />
          </a-form-item>
        </template>

        <a-form-item label="版本备注">
          <a-input v-model:value="form.remark" placeholder="如：v1 初稿，品牌方评审后定稿" />
        </a-form-item>
      </a-form>
      <template #footer>
        <a-space>
          <a-button @click="formOpen = false">取消</a-button>
          <a-button type="primary" :loading="saving" @click="save">保存</a-button>
        </a-space>
      </template>
    </a-drawer>
  </PageWrapper>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { message } from 'ant-design-vue';
import { ReloadOutlined, PlusOutlined, DeleteOutlined } from '@ant-design/icons-vue';
import PageWrapper from '../../components/PageWrapper.vue';
import { useAuthStore } from '../../stores/auth';
import {
  getTemplates,
  createTemplate,
  updateTemplate,
  deleteTemplates,
} from '../../api/contentpro';
import { getProducts } from '../../api/content';

const auth = useAuthStore();
const brandId = computed(() => auth.currentBrandId ?? 1);

const KINDS = [
  { value: 'script_spec', label: '话术规范' },
  { value: 'vehicle_template', label: '车型内容模板' },
  { value: 'price_formula', label: '价格口径' },
  { value: 'compliance_template', label: '合规审核模板' },
  { value: 'persona', label: '门店人设模板' },
];
const kind = ref('script_spec');
const kindLabel = computed(() => KINDS.find((k) => k.value === kind.value)?.label ?? '');

const columns = [
  { key: 'name', title: '模板名称', width: '45%' },
  { key: 'remark', title: '版本备注' },
  { key: 'status', title: '启用', width: 80 },
  { key: 'ops', title: '操作', width: 130 },
];

const list = ref([]);
const products = ref([]);
const formOpen = ref(false);
const saving = ref(false);

const emptyContent = (k) => {
  if (k === 'script_spec') return { tone: '', dos: [], donts: [], vocabulary: [] };
  if (k === 'vehicle_template') return { titlePatterns: [], sections: [], cta: '' };
  if (k === 'compliance_template') return { bannedWords: [], requiredChecks: [] };
  if (k === 'price_formula') return { intro: '', fixedNumbers: [], models: [], regions: [], wrongPairs: [], tips: '' };
  return { identity: '', traits: [], expertise: [], expressions: [] };
};
const emptyForm = () => ({
  id: null,
  kind: kind.value,
  productId: null,
  name: '',
  summary: '',
  content: emptyContent(kind.value),
  remark: '',
});
const form = ref(emptyForm());

// 地区补贴判活（与后端同口径：北京时间当日 vs 生效/到期日）
const todayCST = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' });
const regionState = (r) => {
  const today = todayCST();
  const start = (r?.startDate ?? '').trim();
  const end = (r?.endDate ?? '').trim();
  if (end && today > end) return 'expired';
  if (start && today < start) return 'future';
  return 'active';
};
const REGION_STATE_TEXT = { active: '生效中', future: '未开始', expired: '已到期' };

// 注入预览：复刻后端 buildPriceBlock 文案（预览车型行全量展示，实际生成只注入匹配当前车型的行；以服务端为准）
const pricePreview = computed(() => {
  if (form.value.kind !== 'price_formula') return '';
  const c = form.value.content ?? {};
  const today = todayCST();
  const lines = [];
  lines.push('【价格口径（最高优先级）：本篇凡涉及价格、算价、优惠、补贴（国补/置换补/地补/尾款/残值/复购减免/车漆补/新购补等）的数字，以下口径是唯一权威来源，必须逐字采用，严禁自编、估算或使用口径以外的任何数字；与算价无关的笔记不要主动展开价格】');
  if ((c.intro ?? '').trim()) lines.push(c.intro.trim());
  const models = (c.models ?? []).filter((m) => (m?.name ?? '').trim() || (m?.calc ?? '').trim());
  if (models.length) {
    lines.push('车型算价公式：');
    for (const m of models) {
      const head = `- ${m.name}${(m.msrp ?? '').trim() ? `（起售价 ${m.msrp}）` : ''}：${m.calc}`;
      lines.push((m.extra ?? '').trim() ? `${head}；${m.extra}` : head);
    }
  }
  const fixed = (c.fixedNumbers ?? []).filter((x) => String(x).trim());
  if (fixed.length) {
    lines.push('固定补贴数字（提到相应补贴必须用此数字）：');
    for (const f of fixed) lines.push(`- ${f}`);
  }
  const regions = (c.regions ?? []).filter((r) => (r?.name ?? '').trim());
  const active = regions.filter((r) => regionState(r) === 'active');
  if (active.length) {
    lines.push(`当前可叠加的地区补贴（截至今天 ${today} 仍在有效期内，算该地区价必须按下式叠加；未列出的地区不要编造地补数字，可提示以当地政策为准）：`);
    for (const r of active) {
      lines.push(`- ${r.name}地补：${r.amount}${r.startDate || r.endDate ? `（${r.startDate || '…'} 至 ${r.endDate || '…'}）` : ''}`);
      for (const ex of String(r.examples ?? '').split(/\n+/).map((x) => x.trim()).filter(Boolean)) lines.push(`  叠加示例：${ex}`);
    }
  }
  const expired = regions.filter((r) => regionState(r) === 'expired');
  const future = regions.filter((r) => regionState(r) === 'future');
  if (expired.length) lines.push(`【绝对禁止】以下地区补贴已到期，严禁在标题/正文中提及、计算或暗示仍可享受：${expired.map((r) => `${r.name}地补（${r.endDate} 已结束）`).join('、')}。`);
  if (future.length) lines.push(`以下地区补贴尚未开始，暂不要提及或计算：${future.map((r) => `${r.name}地补（${r.startDate} 起）`).join('、')}。`);
  if (active.length) {
    const names = active.map((r) => r.name).join('、');
    lines.push(`范围规则（标题决定本篇口径范围）：标题聚焦${names}时，正文可叠该地区地补，不要写其他城市的具体补贴数字；标题聚焦其他城市或不提城市时，正文只写全国公式，严禁提及或计算${names}的地补，也不要编造任何城市的地补数字（可提示以当地政策为准）；三个候选标题与正文必须聚焦同一城市范围。`);
  }
  if ((c.tips ?? '').trim()) lines.push(c.tips.trim());
  const wrongPairs = (c.wrongPairs ?? []).filter((w) => (w?.from ?? '').trim() && (w?.to ?? '').trim());
  if (wrongPairs.length) lines.push(`严禁出现以下错误写法（历史笔记写错过）：${wrongPairs.map((w) => `「${w.from}」应为「${w.to}」`).join('；')}。`);
  if (lines.length <= 1) return '（空配置——不会注入。请至少配置车型算价公式 / 固定补贴数字 / 地区补贴之一）';
  lines.push('（注：预览中车型行全量展示；实际生成时只注入与所选车型匹配的公式行，以服务端为准）');
  return lines.join('\n');
});

const load = async () => {
  const data = await getTemplates({ brandId: brandId.value, kind: kind.value });
  list.value = data?.list ?? [];
};

const loadProducts = async () => {
  const data = await getProducts({ brandId: brandId.value });
  products.value = data?.list ?? data ?? [];
};

const openForm = (row) => {
  form.value = row
    ? {
        id: row.id,
        kind: row.kind,
        productId: row.productId,
        name: row.name,
        summary: row.summary ?? '',
        content: { ...emptyContent(row.kind), ...(row.content ?? {}) },
        remark: row.remark ?? '',
      }
    : emptyForm();
  if (row?.kind === 'price_formula') {
    const c = form.value.content;
    c.models = (c.models ?? []).map((m) => ({ name: m?.name ?? '', msrp: m?.msrp ?? '', calc: m?.calc ?? '', extra: m?.extra ?? '' }));
    c.regions = (c.regions ?? []).map((r) => ({
      name: r?.name ?? '',
      amount: r?.amount ?? '',
      startDate: r?.startDate ?? '',
      endDate: r?.endDate ?? '',
      examples: Array.isArray(r?.examples) ? r.examples.join('\n') : (r?.examples ?? ''),
    }));
    c.wrongPairs = (c.wrongPairs ?? []).map((w) => ({ from: w?.from ?? '', to: w?.to ?? '' }));
    c.fixedNumbers = c.fixedNumbers ?? [];
  }
  formOpen.value = true;
};

const save = async () => {
  if (!form.value.name.trim()) {
    message.warning('请填写模板名称');
    return;
  }
  saving.value = true;
  try {
    if (form.value.id) {
      await updateTemplate(form.value.id, form.value);
    } else {
      await createTemplate(form.value, { brandId: brandId.value });
    }
    message.success('已保存');
    formOpen.value = false;
    await load();
  } finally {
    saving.value = false;
  }
};

const onToggle = (row, v) => {
  updateTemplate(row.id, { status: v ? 1 : 0 }).then(() => {
    row.status = v ? 1 : 0;
  });
};

const onDelete = (row) => {
  deleteTemplates([row.id]).then(() => {
    message.success('已删除');
    load();
  });
};

onMounted(() => {
  load();
  loadProducts();
});
</script>

<style scoped>
.tp-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}
.tp-hint {
  color: #999;
  font-size: 12px;
}
.tp-name {
  font-weight: 600;
}
.tp-summary {
  color: #999;
  font-size: 12px;
  margin-top: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 380px;
}
.dir-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}
.pf-block {
  border: 1px solid #f0f0f0;
  border-radius: 6px;
  padding: 10px;
  margin-bottom: 8px;
}
.pf-line {
  margin-bottom: 6px;
}
.pf-arrow {
  color: #999;
}
.pf-preview :deep(textarea) {
  font-size: 12px;
  color: #666;
  white-space: pre;
}
</style>

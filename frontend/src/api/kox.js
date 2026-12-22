import request from './request';

export const getKoxAccounts = (params) =>
  request.get('/kox/accounts', { params });

export const createKoxAccount = (data) => request.post('/kox/accounts', data);

export const importKoxAccounts = (accounts, dryRun = false) =>
  request.post('/kox/accounts/import', { accounts, dryRun });

export const updateKoxAccount = (id, data) =>
  request.put(`/kox/accounts/${id}`, data);

export const deleteKoxAccount = (id) =>
  request.delete(`/kox/accounts/${id}`);

export const getKoxOverview = (params) =>
  request.get('/kox/overview', { params });

export const getKoxTasks = (params) => request.get('/kox/tasks', { params });

export const createKoxTask = (data) => request.post('/kox/tasks', data);

export const getKoxTaskDetail = (id) => request.get(`/kox/tasks/${id}`);

export const stopKoxTask = (id) => request.post(`/kox/tasks/${id}/stop`);

export const getModelSales = (params) =>
  request.get('/kox/model-sales', { params });

export const getKoxRanking = (params) =>
  request.get('/kox/ranking', { params });

export const getKoxNotes = (params) =>
  request.get('/kox/notes', { params });

export const getKoxNotesSummary = (params) =>
  request.get('/kox/notes/summary', { params });

export const getKoxWordcloud = (params) =>
  request.get('/kox/notes/wordcloud', { params });

export const getKoxRegionAnalysis = (params) =>
  request.get('/kox/region-analysis', { params });

export const getKoxAccountRanking = (params) =>
  request.get('/kox/account-ranking', { params });

export const getKoxProStaffProgress = (params) =>
  request.get('/kox/pro-staff-progress', { params });

export const getKoxDealerSnapshot = (params) =>
  request.get('/kox/dealer-snapshot', { params });

export const getKoxRegionAdSnapshot = (params) =>
  request.get('/kox/region-ad-snapshot', { params });

export const getMddOverview = (params) =>
  request.get('/kox/mdd/overview', { params });

export const getMddNoteCompliance = (params) =>
  request.get('/kox/mdd/note-compliance', { params });

export const getAiPushOverview = (params) =>
  request.get('/kox/ai-push/overview', { params });

export const triggerAiPushSync = (data) =>
  // 同步命中登录态失效时后端会自动重登再重试（脚本级登录约 15~30s），默认 30s 不够
  request.post('/kox/ai-push/sync', data, { timeout: 180000 });

export const analyzeAiPushNote = (data) =>
  // 抓笔记页+封面视觉+LLM 拆解，全程可达 60s+（命中缓存秒回）
  request.post('/kox/ai-push/analyze', data, { timeout: 180000 });

export const analyzeAiPushTop = (data) =>
  // Top10 逐篇抓正文（限速）+ 封面视觉 + 共性分析，全程约 1~3 分钟（12h 缓存）
  request.post('/kox/ai-push/analyze-top', data, { timeout: 300000 });

export const analyzeAiPushGoal = (data) =>
  // 种草/转化板块拆解：该目标 Top10 逐篇抓正文 + 封面视觉 + 共性分析，全程约 1~3 分钟（12h 缓存）
  request.post('/kox/ai-push/analyze-goal', data, { timeout: 300000 });

import request from './request';

export const getProducts = (params) => request.get('/products', { params });

// 第二参兼容两种传法：brandId 数字（DataLibraryView/MaterialLibraryView）或完整 params 对象。
// ⚠️ axios 1.7 对 {params: 数字} 直接抛 "target must be an object"（请求未发出、无响应），
// 表象是「新增失败：请求失败」——2026-11-30 乐允区新增产品线/产品失败真凶，勿再误判为广告拦截
export const createProduct = (data, brandIdOrParams) =>
  request.post(
    '/content-pro/product-node',
    data,
    {
      params:
        typeof brandIdOrParams === 'number' || typeof brandIdOrParams === 'string'
          ? { brandId: brandIdOrParams }
          : brandIdOrParams,
    },
  );

export const importProducts = (data, params) =>
  request.post('/products/import', data, { params });

export const updateProduct = (id, data) => request.put(`/products/${id}`, data);

export const deleteProduct = (id) => request.delete(`/products/${id}`);

export const moveProduct = (id, direction) =>
  request.patch(`/products/${id}/move`, { direction });

export const getOverview = (params) => request.get('/overview', { params });

export const getPackages = (params) =>
  request.get('/campaign/packages', { params });

export const createPackage = (data, params) =>
  request.post('/campaign/packages', data, { params });

export const updatePackage = (id, data) =>
  request.put(`/campaign/packages/${id}`, data);

export const deletePackage = (id) =>
  request.delete(`/campaign/packages/${id}`);

export const getMaterials = (packageId, params) =>
  request.get(`/campaign/packages/${packageId}/materials`, { params });

export const addMaterial = (packageId, data) =>
  request.post(`/campaign/packages/${packageId}/materials`, data);

export const updateMaterial = (id, data) =>
  request.put(`/campaign/materials/${id}`, data);

export const deleteMaterial = (id) =>
  request.delete(`/campaign/materials/${id}`);

export const submitMaterials = (ids) =>
  request.post('/campaign/materials/batch-submit', { ids });

export const approveMaterial = (id, comment) =>
  request.post('/campaign/reviews/approve', { id, comment });

export const rejectMaterial = (id, comment) =>
  request.post('/campaign/reviews/reject', { id, comment });

export const brandApproveMaterial = (id, comment) =>
  request.post('/campaign/reviews/brand-approve', { id, comment });

export const brandRejectMaterial = (id, comment) =>
  request.post('/campaign/reviews/brand-reject', { id, comment });

export const getBatchTasks = (params) =>
  request.get('/batch-tasks', { params });

export const createBatchTask = (data) => request.post('/batch-tasks', data);

export const cancelBatchTask = (id) => request.post(`/batch-tasks/${id}/cancel`);

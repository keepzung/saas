import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  build: {
    // 按库拆 chunk：echarts 仅供图表页（懒加载路由）使用，拆出后不再进首屏；
    // antd/vue 单独成 chunk 便于长缓存（内容不变则命中浏览器缓存）
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-antd': ['ant-design-vue', '@ant-design/icons-vue'],
          'vendor-echarts': ['echarts'],
          'vendor-vue': ['vue', 'vue-router', 'pinia'],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.VITE_PROXY_TARGET ?? 'http://localhost:3000',
        changeOrigin: true,
      },
      '/uploads': {
        target: process.env.VITE_PROXY_TARGET ?? 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },});

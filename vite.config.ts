import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  plugins: [vue()],
  base: './',
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  build: {
    // 资源全部平铺到 dist 根目录，便于上传到 Supabase Storage 等
    // 只支持「逐文件上传」、不支持文件夹上传的静态托管
    assetsDir: '',
    chunkSizeWarningLimit: 2000
  }
})

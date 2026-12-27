import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
export default defineConfig({
  base: './',
  plugins: [vue()],
  build: { target: 'es2022', assetsInlineLimit: 0, cssCodeSplit: false },
  worker: { format: 'iife' },
})

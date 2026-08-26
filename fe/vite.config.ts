import { fileURLToPath, URL } from 'node:url'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    // 5173 이 점유되면 조용히 5174 로 옮기지 말고 실패시킨다.
    // 포트가 바뀌면 백엔드 CORS 허용 출처와 어긋나 API 호출이 전부 막힌다.
    strictPort: true,
  },
})

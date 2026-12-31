import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  // Forward relative /api requests to the local Express backend so HttpOnly
  // refresh cookies stay same-origin during local development.
  server: {
    proxy: {
      '/api': {
        // Use explicit IPv4 loopback to avoid Windows localhost (::1 vs 127.0.0.1)
        // first-request ECONNRESET/ECONNREFUSED proxy hiccups.
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
    },
  },
})

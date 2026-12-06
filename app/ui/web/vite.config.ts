import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The pipeline server (UI/server) runs on 8000; the browser talks to /api and
// this proxy forwards it, so no origin is baked into the build. SSE needs the
// proxy left unbuffered, which is Vite's default for streamed responses.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': {
        target: process.env.VITE_API_TARGET ?? 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
})

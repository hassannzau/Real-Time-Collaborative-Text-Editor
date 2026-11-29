/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Where the Spring Boot backend runs. The end-to-end tests start one on another port.
const backendUrl = process.env.BACKEND_URL ?? 'http://localhost:8080'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Forward API and WebSocket calls to the Spring Boot backend.
    proxy: {
      '/api': backendUrl,
      '/ws': { target: backendUrl, ws: true },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'], // e2e/ is for Playwright, not Vitest
  },
})

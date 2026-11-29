import { defineConfig } from '@playwright/test'

/**
 * End-to-end tests: real browsers, real frontend, real backend, real database.
 *
 * Playwright starts its own backend (port 8081, using the TEST database) and its own Vite server
 * (port 5174), so it never touches your dev data and does not clash with an app you already run
 * on 8080 / 5173.
 *
 * Browser: your installed Google Chrome locally; on CI, Playwright's own Chromium
 * (installed with `npx playwright install chromium`).
 */
const BACKEND_PORT = 8081
const FRONTEND_PORT = 5174
const isCI = !!process.env.CI

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: isCI ? 1 : 0,
  reporter: isCI ? 'list' : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://localhost:${FRONTEND_PORT}`,
    channel: isCI ? undefined : 'chrome',
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: './mvnw -q spring-boot:run',
      cwd: '../backend',
      url: `http://localhost:${BACKEND_PORT}/api/health`,
      timeout: 180_000,
      reuseExistingServer: false,
      env: {
        SERVER_PORT: String(BACKEND_PORT),
        SPRING_DATASOURCE_URL:
          process.env.E2E_DATASOURCE_URL ?? 'jdbc:mariadb://localhost:3306/real_time_collaborative_test',
        APP_ALLOWED_ORIGINS: `http://localhost:${FRONTEND_PORT}`,
      },
    },
    {
      command: `npm run dev -- --port ${FRONTEND_PORT} --strictPort`,
      url: `http://localhost:${FRONTEND_PORT}`,
      timeout: 60_000,
      reuseExistingServer: false,
      env: { BACKEND_URL: `http://localhost:${BACKEND_PORT}` },
    },
  ],
})

import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: /.*\.spec\.ts/,
  timeout: 45_000,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:1420',
    viewport: { width: 1280, height: 860 },
    headless: true,
  },
  ...(process.env.PLAYWRIGHT_SKIP_WEBSERVER === '1'
    ? {}
    : {
        webServer: {
          command: 'npm run build && npx vite preview --host 127.0.0.1 --port 1420 --strictPort',
          url: 'http://127.0.0.1:1420',
          reuseExistingServer: true,
          timeout: 60_000,
        },
      }),
});

import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  // One API process holds the selected repository across browser contexts.
  workers: 1,
  timeout: 30_000,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:15180',
    trace: 'on-first-retry',
  },
  webServer: [{
    command: 'node --import tsx src/backend/server.ts --host 127.0.0.1 --port 13100',
    env: { REPO_ROOT: '', CANOPYTAG_WORKSPACE: '', CANOPYTAG_PRIVATE_TERMS: '' },
    url: 'http://127.0.0.1:13100/api/config',
    reuseExistingServer: false,
    timeout: 120_000,
  }, {
    command: 'npm run dev:frontend -- --host 127.0.0.1 --port 15180 --strictPort',
    env: { CANOPYTAG_E2E: '1', CANOPYTAG_WORKSPACE: '', CANOPYTAG_PRIVATE_TERMS: '' },
    url: 'http://127.0.0.1:15180',
    reuseExistingServer: false,
    timeout: 120_000,
  }],
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});

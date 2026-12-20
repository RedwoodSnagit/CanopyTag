import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';

// A local workspace may start beside an existing editor. Only the launcher
// selects the paired API port. A browser never supplies the proxy address.
const workspacePort = Number(process.env.CANOPYTAG_WORKSPACE_API_PORT);
const apiPort = process.env.CANOPYTAG_WORKSPACE && Number.isInteger(workspacePort)
  && workspacePort > 0 && workspacePort <= 65535 ? workspacePort : 3100;

export default defineConfig({
  plugins: [react()],
  root: '.',
  resolve: {
    alias: {
      '@shared': path.resolve(import.meta.dirname, 'src/shared'),
    },
  },
  server: {
    port: 5180,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:' + apiPort,
        changeOrigin: true,
      },
    },
  },
  test: {
    exclude: [
      ...configDefaults.exclude,
      'tests/e2e/**',
      'output/**', // Local captures can include one-off Playwright specs.
      'playwright.config.ts',
      '.claude/**',
      '.worktrees/**',
    ],
  },
});

import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';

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
    strictPort: true,
    cors: false,
    fs: {
      deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.claude/**',
        '**/.mcp.json*', '**/canopytag/**/profile.local.json*', '**/private-terms.local.txt*',
        '**/.analytics.json*', '**/.active_work.json*', '**/*.log'],
    },
    proxy: {
      '/api': {
        target: process.env.CANOPYTAG_E2E === '1' ? 'http://127.0.0.1:13100' : 'http://127.0.0.1:3100',
      },
    },
  },
  test: {
    exclude: [
      ...configDefaults.exclude,
      'tests/e2e/**',
      'playwright.config.ts',
      '.claude/**',
      '.worktrees/**',
    ],
  },
});

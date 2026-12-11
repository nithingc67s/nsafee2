import fs from 'node:fs';
import { defineConfig } from '@playwright/test';

const HEADLESS_SHELL = '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell';
const executablePath = fs.existsSync(HEADLESS_SHELL) ? HEADLESS_SHELL : undefined;

export default defineConfig({
  testDir: './tests/system',
  timeout: 45000,
  expect: { timeout: 10000 },
  workers: 1,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:3101',
    headless: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      executablePath,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        '--allow-loopback-in-peer-connection',
        '--disable-features=WebRtcHideLocalIpsWithMdns'
      ]
    }
  },
  webServer: {
    command: 'node tests/system/e2e-server.js',
    url: 'http://127.0.0.1:3101/api/health',
    reuseExistingServer: false,
    timeout: 60000,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      SERVE_DIST_STATIC: '1'
    }
  },
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium' }
    }
  ]
});

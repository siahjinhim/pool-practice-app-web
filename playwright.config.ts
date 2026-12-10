import { defineConfig, devices } from '@playwright/test'

const defaultChannel = process.env.CI
  ? undefined
  : process.platform === 'win32'
    ? 'msedge'
    : undefined

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'on-first-retry',
    channel: defaultChannel,
  },
  projects: [
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        channel: defaultChannel,
        viewport: { width: 1280, height: 860 },
      },
    },
    {
      name: 'phone',
      use: {
        ...devices['Pixel 7'],
        channel: defaultChannel,
        viewport: { width: 390, height: 844 },
      },
    },
  ],
  webServer: {
    command: 'npm run preview -- --port 4173 --host 127.0.0.1',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 60000,
  },
})

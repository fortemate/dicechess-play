import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
	testDir: 'e2e/handoff',
	workers: 1,
	retries: 0,
	timeout: 90_000,
	forbidOnly: !!process.env.CI,
	reporter: process.env.CI ? [['github'], ['list']] : [['list']],
	use: {
		baseURL: 'http://play.localhost:4179',
		serviceWorkers: 'allow',
		trace: 'retain-on-failure',
	},
	projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
	webServer: {
		command: 'node scripts/handoff-test-server.mjs',
		url: 'http://127.0.0.1:4179',
		reuseExistingServer: false,
		timeout: 30_000,
	},
});

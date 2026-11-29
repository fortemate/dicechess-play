import { defineConfig } from '@playwright/test';

// Run against the local production build with npm run test:mobile-layout.
const baseURL = 'http://localhost:4176';

export default defineConfig({
	testDir: 'e2e/acceptance',
	testMatch: 'mobile-game.spec.ts',
	outputDir: 'test-results/mobile-layout',
	forbidOnly: !!process.env.CI,
	use: { baseURL, browserName: 'chromium', trace: 'retain-on-failure' },
	webServer: {
		command: 'npm run preview -- --port 4176 --strictPort',
		url: baseURL,
		reuseExistingServer: false,
	},
});

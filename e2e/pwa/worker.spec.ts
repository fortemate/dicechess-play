import { test, expect, type Page } from '@playwright/test';

async function controlled(page: Page, route: string) {
	await page.goto(route);
	await expect
		.poll(
			() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.active),
			// A first install precaches the complete production asset graph on a cold browser.
			{ timeout: 30_000 },
		)
		.toBe(true);
	await page.reload();
	await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
	expect(
		await page.evaluate(() => new URL(navigator.serviceWorker.controller!.scriptURL).pathname),
	).toBe('/sw.js');
	expect(
		await page.evaluate(
			async () => new URL((await navigator.serviceWorker.getRegistration())!.scope).pathname,
		),
	).toBe('/');
}

for (const route of ['/', '/players/example', '/live/example', '/replay/example']) {
	test(`production worker controls direct route ${route} and serves its offline shell`, async ({
		page,
		context,
	}) => {
		await controlled(page, route);
		await context.setOffline(true);
		await page.reload();
		await expect.poll(() => page.evaluate(() => window.__dcBooted)).toBe(true);
		expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
	});
}

test('fetch data is not cached as navigation and recovers online', async ({ page, context }) => {
	await controlled(page, '/me');
	const read = () => page.evaluate(async () => (await fetch('/__pwa_test__/volatile')).json());
	const first = await read();
	await context.setOffline(true);
	expect(
		await read().then(
			() => false,
			() => true,
		),
	).toBe(true);
	await context.setOffline(false);
	expect((await read()).value).toBeGreaterThan(first.value);
});

test('a new production build waits until the active practice game ends', async ({
	page,
	request,
}) => {
	// A game against a starter bot is set up on Play and played at /practice.
	await controlled(page, '/play');
	await page.getByRole('button', { name: 'Start game', exact: true }).first().click();
	await expect(page).toHaveURL(/\/practice$/);
	await expect(page.locator('cg-board')).toBeVisible();
	await page.evaluate(() => {
		sessionStorage.setItem('pwa-reload-count', '0');
		window.addEventListener('beforeunload', () =>
			sessionStorage.setItem(
				'pwa-reload-count',
				String(Number(sessionStorage.getItem('pwa-reload-count')) + 1),
			),
		);
	});
	await request.post('/__pwa_test__/publish');
	await page.evaluate(async () => {
		await (await navigator.serviceWorker.getRegistration())!.update();
	});
	await expect
		.poll(() =>
			page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting),
		)
		.toBe(true);
	// Let the app flush its waiting-worker callback and render before checking the hold.
	await page.evaluate(
		() =>
			new Promise<void>((resolve) => {
				requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
			}),
	);
	expect(await page.evaluate(() => sessionStorage.getItem('pwa-reload-count'))).toBe('0');
	expect(
		await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting),
	).toBe(true);
	await page.getByRole('button', { name: 'Resign', exact: true }).click();
	await page.getByRole('button', { name: 'Press again to resign', exact: true }).click();
	await expect
		.poll(() => page.evaluate(() => sessionStorage.getItem('pwa-reload-count')).catch(() => null))
		.toBe('1');
	await expect(page.getByRole('button', { name: 'Start game', exact: true })).toBeVisible();
	await expect
		.poll(() =>
			page
				.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting)
				.catch(() => true),
		)
		.toBe(false);
});

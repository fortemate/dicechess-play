import { randomUUID } from 'node:crypto';
import { devices, test, expect, type Page } from '@playwright/test';
import { buildJoinUrl } from '../../src/lib/live/seatLink';
import type { CreateGameResponse } from '../../src/lib/live/liveTypes';

const deadline = 30_000;

test.beforeEach(async ({ request }) => {
	expect((await request.post('/__pwa_test__/publish?revision=a')).status()).toBe(204);
});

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

async function update(page: Page) {
	await page
		.evaluate(async () => {
			await (await navigator.serviceWorker.getRegistration())!.update();
		})
		.catch((error: unknown) => {
			if (!String(error).includes('Execution context was destroyed')) throw error;
		});
}

async function settleRegistration(page: Page) {
	await update(page);
	await page.evaluate(
		() =>
			new Promise<void>((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
			),
	);
}

function documentRevisions(page: Page) {
	const revisions: string[] = [];
	page.on('response', (response) => {
		if (response.request().resourceType() !== 'document') return;
		const revision = response.headers()['x-pwa-test-revision'];
		if (revision) revisions.push(revision);
	});
	return revisions;
}

async function gameRecords(page: Page): Promise<string[]> {
	return page.evaluate(async () => {
		if (!(await indexedDB.databases()).some(({ name }) => name === 'dicechess-play-db')) return [];
		return new Promise((resolve, reject) => {
			const database = indexedDB.open('dicechess-play-db');
			database.onerror = () => reject(database.error);
			database.onsuccess = () => {
				const db = database.result;
				const read = db.transaction('local_games').objectStore('local_games').getAll();
				read.onerror = () => {
					db.close();
					reject(read.error);
				};
				read.onsuccess = () => {
					db.close();
					resolve(read.result.map(({ id }) => id).sort());
				};
			};
		});
	});
}

async function startPractice(page: Page) {
	await page.getByRole('button', { name: 'Start game', exact: true }).first().click();
	await expect(page).toHaveURL(/\/practice$/);
	await expect(page.locator('cg-board')).toBeVisible();
}

async function resign(page: Page, mobile = false) {
	if (mobile) await page.getByRole('button', { name: 'More game options', exact: true }).click();
	await page.getByRole('button', { name: 'Resign', exact: true }).click();
	await page.getByRole('button', { name: 'Press again to resign', exact: true }).click();
}

async function waiting(page: Page) {
	return page.evaluate(
		async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state,
	);
}

async function precachedShells(page: Page) {
	return page.evaluate(async () => {
		const revisions = new Set<string>();
		for (const name of await caches.keys()) {
			const cache = await caches.open(name);
			for (const request of await cache.keys()) {
				if (new URL(request.url).pathname !== '/index.html') continue;
				const revision = (await cache.match(request))?.headers.get('x-pwa-test-revision');
				if (revision) revisions.add(revision);
			}
		}
		return [...revisions].sort();
	});
}

for (const name of ['desktop', 'mobile'] as const) {
	for (const settled of [false, true]) {
		test(`idle ${name} installation updates once (${settled ? 'settled' : 'immediate'})`, async ({
			browser,
			baseURL,
			request,
		}) => {
			const context = await browser.newContext({
				...(name === 'mobile' ? devices['Pixel 7'] : {}),
				baseURL,
			});
			try {
				const page = await context.newPage();
				await controlled(page, '/play');
				const revisions = documentRevisions(page);
				if (settled) await settleRegistration(page);
				await request.post('/__pwa_test__/publish');
				await update(page);
				await expect.poll(() => revisions, { timeout: deadline }).toEqual(['b']);
				await expect.poll(() => page.evaluate(() => window.__dcBooted)).toBe(true);
				expect(await waiting(page)).toBeUndefined();
			} finally {
				await context.close();
			}
		});
	}
}

for (const settled of [false, true]) {
	test(`idle profile waits for a cold practice tab and its new game record (${settled ? 'settled' : 'immediate'})`, async ({
		context,
		page,
		request,
	}, testInfo) => {
		await controlled(page, '/play');
		await startPractice(page);
		await resign(page);
		await expect.poll(async () => (await gameRecords(page)).length).toBe(1);
		const prior = await gameRecords(page);
		const game = await context.newPage();
		await page.close();
		await controlled(game, '/play');
		await startPractice(game);
		const idle = await context.newPage();
		const opponentsResponses: number[] = [];
		idle.on('response', (response) => {
			if (new URL(response.url()).pathname.endsWith('/opponents')) {
				opponentsResponses.push(response.status());
			}
		});
		await idle.goto('/me');
		await expect.poll(() => idle.evaluate(() => window.__dcBooted)).toBe(true);
		await idle.getByRole('button', { name: 'Dark', exact: true }).click();
		await expect(idle.locator('html')).toHaveAttribute('data-theme', 'dark');
		if (process.env.PLAY_PWA_TEST_API_URL) {
			await expect.poll(() => opponentsResponses.length).toBeGreaterThan(0);
			expect(opponentsResponses).toEqual([200]);
		}
		const gameRevisions = documentRevisions(game);
		const idleRevisions = documentRevisions(idle);
		if (settled) await settleRegistration(idle);
		await request.post('/__pwa_test__/publish');
		await update(idle);
		await expect.poll(() => waiting(game), { timeout: deadline }).toBe('installed');
		const scripts = await (await request.get('/__pwa_test__/worker-requests')).json();
		expect(scripts).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ revision: 'a', status: 200 }),
				expect.objectContaining({ revision: 'b', status: 200 }),
			]),
		);
		await testInfo.attach('native-worker-requests', {
			body: JSON.stringify(scripts),
			contentType: 'application/json',
		});
		expect(await precachedShells(game)).toEqual(['a', 'b']);
		await expect(game.getByRole('button', { name: 'Resign', exact: true })).toBeVisible();
		expect(await waiting(game)).toBe('installed');
		expect(gameRevisions).toEqual([]);
		expect(idleRevisions).toEqual([]);
		if (process.env.PLAY_PWA_TEST_API_URL) expect(opponentsResponses).toEqual([200]);

		await game.bringToFront();
		await resign(game);
		await expect.poll(() => gameRevisions, { timeout: deadline }).toEqual(['b']);
		await expect.poll(() => idleRevisions, { timeout: deadline }).toEqual(['b']);
		await expect.poll(() => precachedShells(game)).toEqual(['b']);
		await expect.poll(async () => (await gameRecords(game)).length).toBe(2);
		expect(await gameRecords(game)).toContain(prior[0]);
		await expect(idle.locator('html')).toHaveAttribute('data-theme', 'dark');
		if (process.env.PLAY_PWA_TEST_API_URL) {
			await expect.poll(() => opponentsResponses.length).toBeGreaterThan(1);
			expect(opponentsResponses).toEqual([200, 200]);
		}
	});
}

test('legacy installed documents can close safely and reopen on the new worker', async ({
	browser,
	baseURL,
	request,
}) => {
	test.skip(!process.env.PLAY_PWA_LEGACY_DIST, 'Requires the baseline production distribution');
	await request.post('/__pwa_test__/publish?revision=legacy');
	const context = await browser.newContext({ baseURL });
	try {
		const game = await context.newPage();
		await controlled(game, '/play');
		await startPractice(game);
		const idle = await context.newPage();
		await idle.goto('/me');
		await expect.poll(() => idle.evaluate(() => window.__dcBooted)).toBe(true);
		const gameRevisions = documentRevisions(game);
		await request.post('/__pwa_test__/publish');
		await update(idle);
		await expect.poll(() => waiting(game), { timeout: deadline }).toBe('installed');
		await resign(game);
		await expect.poll(async () => (await gameRecords(game)).length).toBe(1);
		const prior = await gameRecords(game);
		expect(gameRevisions).toEqual([]);
		expect(await waiting(game)).toBe('installed');
		await idle.close();
		await game.close();
		const reopened = await context.newPage();
		const revisions = documentRevisions(reopened);
		await reopened.goto('/play');
		await expect.poll(() => revisions, { timeout: deadline }).toContain('b');
		await expect.poll(() => reopened.evaluate(() => window.__dcBooted)).toBe(true);
		expect(await gameRecords(reopened)).toEqual(prior);
	} finally {
		await context.close();
	}
});

for (const name of ['desktop', 'mobile'] as const) {
	test(`connected ${name} tabs retain the live game through a waiting update`, async ({
		browser,
		baseURL,
		request,
	}, testInfo) => {
		const api = process.env.PLAY_PWA_TEST_API_URL;
		test.skip(!api, 'Requires the isolated Play API and shared HTTP cache');
		const home = baseURL!;
		const context = await browser.newContext({
			...(name === 'mobile' ? devices['Pixel 7'] : {}),
			baseURL: home,
		});
		const opponentContext = await browser.newContext({ baseURL: home });
		try {
			const created = await request.post(`${api}/games`, {
				data: {
					white: randomUUID(),
					black: randomUUID(),
					timeControl: { Fischer: { initialSeconds: 240, incrementSeconds: 2 } },
					awaitJoins: true,
				},
			});
			expect(created.ok()).toBe(true);
			const { gameId, tokens } = (await created.json()) as CreateGameResponse;
			expect(tokens).toHaveLength(2);
			const ratingUrl = `${api}/games/${gameId}/rating`;
			expect((await request.get(ratingUrl)).status()).toBe(404);
			const game = await context.newPage();
			const idle = await context.newPage();
			const opponent = await opponentContext.newPage();
			await controlled(game, '/play');
			await idle.goto('/leaderboard');
			await expect.poll(() => idle.evaluate(() => window.__dcBooted)).toBe(true);
			const events: string[] = [];
			game.on('websocket', (socket) => {
				socket.on('framereceived', ({ payload }) => {
					events.push(...Object.keys(JSON.parse(payload.toString()) as object));
				});
			});
			for (const [view, seat] of [
				[game, tokens[0]],
				[opponent, tokens[1]],
			] as const) {
				await view.goto(buildJoinUrl(home, gameId, seat.token, seat.seat));
			}
			await expect(game.locator('cg-board')).toBeVisible();
			await expect.poll(() => events).toContain('Snapshot');
			const gameAction = game.getByRole('button', {
				name: name === 'mobile' ? 'More game options' : 'Resign',
				exact: true,
			});
			await expect(gameAction).toBeVisible();
			const gameRevisions = documentRevisions(game);
			const idleRevisions = documentRevisions(idle);
			await request.post('/__pwa_test__/publish');
			await update(idle);
			await expect.poll(() => waiting(game), { timeout: deadline }).toBe('installed');
			await expect(gameAction).toBeVisible();
			expect(gameRevisions).toEqual([]);
			expect(idleRevisions).toEqual([]);
			await resign(opponent);
			await expect.poll(() => events).toContain('GameEnded');
			await expect.poll(() => gameRevisions, { timeout: deadline }).toEqual(['b']);
			await expect.poll(() => idleRevisions, { timeout: deadline }).toEqual(['b']);

			await expect
				.poll(async () => (await request.get(ratingUrl)).status(), { timeout: deadline })
				.toBe(200);
			const result = await request.get(ratingUrl);
			const outcome = await result.json();
			expect(outcome).toMatchObject({
				gameId,
				ratingDomain: 'casual',
				outcome: 'casual',
				white: null,
				black: null,
			});
			expect((await request.get(`${api}/games/${gameId}/history`)).ok()).toBe(true);
			// A repeated stable object uses the real shared cache. Mutable leaderboard
			// reads pass through it and remain usable after the document is replaced.
			await request.get(`${api}/health`);
			expect((await request.get(`${api}/health`)).headers()['x-compat-cache']).toBe('HIT');
			const board = await request.get(`${api}/leaderboard?kind=all&category=blitz`);
			expect(board.ok()).toBe(true);
			expect(board.headers()['cache-control']).toBe('no-store');
			expect(board.headers()['x-compat-cache']).toBe('MISS-OR-PASS');
			await context.setOffline(true);
			await idle.reload();
			await expect.poll(() => idle.evaluate(() => window.__dcBooted)).toBe(true);
			await expect(idle.getByRole('alert')).toContainText(
				'The leaderboard is unavailable right now',
			);
			await context.setOffline(false);
			await idle.reload();
			await expect(idle.getByRole('alert')).toHaveCount(0);
			await testInfo.attach('database-join', {
				body: JSON.stringify({
					gameId,
					outcome,
					snapshots: events.filter((value) => value === 'Snapshot').length,
				}),
				contentType: 'application/json',
			});
		} finally {
			await opponentContext.close();
			await context.close();
		}
	});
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

for (const name of ['desktop', 'mobile'] as const) {
	for (const settled of [false, true]) {
		test(`practice ${name} waits for the game to end (${settled ? 'settled' : 'immediate'})`, async ({
			browser,
			baseURL,
			request,
		}) => {
			const mobile = name === 'mobile';
			const context = await browser.newContext({ ...(mobile ? devices['Pixel 7'] : {}), baseURL });
			try {
				const page = await context.newPage();
				await controlled(page, '/play');
				await startPractice(page);
				const revisions = documentRevisions(page);
				if (settled) await settleRegistration(page);
				await request.post('/__pwa_test__/publish');
				await update(page);
				await expect.poll(() => waiting(page), { timeout: deadline }).toBe('installed');
				await expect(page.locator('cg-board')).toBeVisible();
				expect(await precachedShells(page)).toEqual(['a', 'b']);
				expect(revisions).toEqual([]);
				await resign(page, mobile);
				await expect.poll(() => revisions, { timeout: deadline }).toEqual(['b']);
				await expect.poll(async () => (await gameRecords(page)).length).toBe(1);
				await expect.poll(() => precachedShells(page)).toEqual(['b']);
			} finally {
				await context.close();
			}
		});
	}
}

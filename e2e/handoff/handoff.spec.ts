import { expect, test, type Page } from '@playwright/test';

const OLD_AUTO = 'http://localhost:4178';
const NEW_PLAY = 'http://play.localhost:4179';
const OLD_MANUAL = 'http://localhost:4180';

const GUEST_A = 'guest:019c8e2a-7b30-7000-8000-00000000000a';
const GUEST_B = 'guest:019c8e2a-7b30-7000-8000-00000000000b';

test.beforeEach(async ({ request }) => {
	await request.post(`${OLD_AUTO}/__handoff_test__/mode?mode=auto`);
});

interface SeedGame {
	id: string;
	bot_id: string;
	player_color: 'WHITE' | 'BLACK';
	result: number;
	start_time: string;
	sync_status: 'pending' | 'synced';
	moves_history: Array<{
		turn_number: number;
		active_color: 'WHITE' | 'BLACK';
		start_dfen: string;
		moves: Array<{ uci: string; piece: string; is_capture: boolean }>;
		end_dfen: string;
	}>;
}

function makeGame(
	id: string,
	syncStatus: 'pending' | 'synced',
	startTime: string,
	moves = 1,
	result = 1,
	uniqueSeed?: number,
): SeedGame {
	const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
	return {
		id,
		bot_id: 'bot:greedy',
		player_color: 'WHITE',
		result,
		start_time: startTime,
		sync_status: syncStatus,
		moves_history: Array.from({ length: moves }, (_, idx) => {
			const mix = ((uniqueSeed ?? 0) * 131 + idx * 37) >>> 0;
			const uci =
				uniqueSeed === undefined
					? 'e2e4'
					: `${files[mix % 8]}${(mix % 6) + 2}${files[(mix >> 3) % 8]}${((mix >> 6) % 6) + 2}`;
			const tag =
				uniqueSeed === undefined
					? '1,2,3'
					: `${(mix % 6) + 1},${((mix >> 3) % 6) + 1},${((mix >> 6) % 6) + 1}`;
			return {
				turn_number: idx + 1,
				active_color: idx % 2 === 0 ? ('WHITE' as const) : ('BLACK' as const),
				start_dfen: `rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - ${idx} ${mix % 97} ${tag}`,
				moves: [{ uci, piece: 'P', is_capture: (mix & 1) === 1 }],
				end_dfen: `rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - ${idx + 1} ${(mix >> 4) % 97} ${tag}`,
			};
		}),
	};
}

async function seedOrigin(
	page: Page,
	seedUrl: string,
	options: {
		guestId?: string;
		localStorage?: Record<string, string>;
		games?: SeedGame[];
		followIntent?: string[];
		friendInvite?: { gameId: string; url: string };
	},
) {
	await page.goto(seedUrl, { waitUntil: 'load' });
	await page.evaluate(async (opts) => {
		localStorage.clear();
		sessionStorage.clear();
		if (opts.guestId) localStorage.setItem('dicechess-play-guest-id', opts.guestId);
		for (const [k, v] of Object.entries(opts.localStorage ?? {})) {
			localStorage.setItem(k, v);
		}
		if (opts.followIntent) {
			sessionStorage.setItem('dicechess-play-follow-intent', JSON.stringify(opts.followIntent));
		}
		if (opts.friendInvite) {
			sessionStorage.setItem('dicechess-play-friend-invite', JSON.stringify(opts.friendInvite));
		}

		await new Promise<void>((resolve, reject) => {
			const req = indexedDB.open('dicechess-play-db', 1);
			req.onupgradeneeded = () => {
				const db = req.result;
				if (!db.objectStoreNames.contains('local_games')) {
					const store = db.createObjectStore('local_games', { keyPath: 'id' });
					store.createIndex('by-sync-status', 'sync_status');
					store.createIndex('by-start-time', 'start_time');
				}
			};
			req.onerror = () => reject(req.error);
			req.onsuccess = () => {
				const db = req.result;
				const tx = db.transaction('local_games', 'readwrite');
				const store = tx.objectStore('local_games');
				store.clear();
				for (const g of opts.games ?? []) {
					store.put(g);
				}
				tx.oncomplete = () => {
					db.close();
					resolve();
				};
				tx.onerror = () => reject(tx.error);
			};
		});
	}, options);
}

async function readOriginState(page: Page) {
	return page.evaluate(async () => {
		const guestId = localStorage.getItem('dicechess-play-guest-id');
		const theme = localStorage.getItem('dicechess-theme');
		const botAlgorithm = localStorage.getItem('botAlgorithm');
		const botStats = localStorage.getItem('botStats');
		const followIntent = sessionStorage.getItem('dicechess-play-follow-intent');
		const friendInvite = sessionStorage.getItem('dicechess-play-friend-invite');
		const games = await new Promise<Array<{ id: string; sync_status: string; result: number }>>(
			(resolve, reject) => {
				const req = indexedDB.open('dicechess-play-db', 1);
				req.onupgradeneeded = () => {
					const db = req.result;
					if (!db.objectStoreNames.contains('local_games')) {
						const store = db.createObjectStore('local_games', { keyPath: 'id' });
						store.createIndex('by-sync-status', 'sync_status');
						store.createIndex('by-start-time', 'start_time');
					}
				};
				req.onerror = () => reject(req.error);
				req.onsuccess = () => {
					const db = req.result;
					const tx = db.transaction('local_games', 'readonly');
					const getAll = tx.objectStore('local_games').getAll();
					getAll.onsuccess = () => {
						db.close();
						resolve(getAll.result as Array<{ id: string; sync_status: string; result: number }>);
					};
					getAll.onerror = () => reject(getAll.error);
				};
			},
		);
		return { guestId, theme, botAlgorithm, botStats, followIntent, friendInvite, games };
	});
}

test.describe('cross-origin guest hand-off (#298)', () => {
	test.afterEach(async ({ request }) => {
		await request.post(`${OLD_AUTO}/__handoff_test__/mode?mode=auto`);
	});

	test('Order 1 + repeat merge: carries guest identity, settings, IndexedDB games & session state without leaking to URL or network', async ({
		page,
	}) => {
		const leakedRequests: string[] = [];
		page.on('request', (req) => {
			const url = req.url();
			const referer = req.headers()['referer'] ?? '';
			const isApiCall = url.startsWith('http://127.0.0.1:4181/');
			if (
				(!isApiCall && (url.includes('guest:') || url.includes('guest%3A'))) ||
				url.includes('dc-handoff') ||
				referer.includes('guest:') ||
				referer.includes('guest%3A') ||
				referer.includes('dc-handoff')
			) {
				leakedRequests.push(`${req.method()} ${url} (referer=${referer})`);
			}
		});

		await seedOrigin(page, `${OLD_AUTO}/rules`, {
			guestId: GUEST_A,
			localStorage: {
				'dicechess-theme': 'light',
				botAlgorithm: 'thinkle',
				botStats: JSON.stringify({ thinkle: { wins: 3, losses: 1, draws: 0 } }),
			},
			games: [
				makeGame('game-synced-1', 'synced', '2026-12-16T10:00:00Z'),
				makeGame('game-pending-1', 'pending', '2026-12-16T11:00:00Z'),
			],
			followIntent: ['live-chain-1'],
			friendInvite: { gameId: 'friend-1', url: `${OLD_AUTO}/live/friend-1?seat=secret1&as=white` },
		});

		await page.goto(`${OLD_AUTO}/play?tab=friend`);
		await expect(page).toHaveURL(`${NEW_PLAY}/play?tab=friend`);
		await expect(page.getByRole('heading', { name: 'Play', exact: true })).toBeVisible();

		const urlCheck = await page.evaluate(() => ({
			href: window.location.href,
			hash: window.location.hash,
			search: window.location.search,
			themeAttr: document.documentElement.dataset.theme,
		}));
		expect(urlCheck.hash).toBe('');
		expect(urlCheck.href).not.toContain('guest:');
		expect(urlCheck.href).not.toContain('dc-handoff');
		expect(urlCheck.search).toBe('?tab=friend');
		expect(urlCheck.themeAttr).toBe('light');

		const state = await readOriginState(page);
		expect(state.guestId).toBe(GUEST_A);
		expect(state.theme).toBe('light');
		expect(state.botAlgorithm).toBe('thinkle');
		expect(JSON.parse(state.botStats ?? '{}')).toEqual({
			thinkle: { wins: 3, losses: 1, draws: 0 },
		});
		expect(state.games.map((g) => g.id).sort()).toEqual(['game-pending-1', 'game-synced-1']);
		expect(JSON.parse(state.followIntent ?? '[]')).toEqual(['live-chain-1']);
		expect(JSON.parse(state.friendInvite ?? '{}')).toEqual({
			gameId: 'friend-1',
			url: `${NEW_PLAY}/live/friend-1?seat=secret1&as=white`,
		});

		// Repeat trip after adding a new game on the old origin + editing theme on the new origin
		await page.evaluate(() => localStorage.setItem('dicechess-theme', 'dark'));
		await seedOrigin(page, `${OLD_AUTO}/rules`, {
			guestId: GUEST_A,
			localStorage: { 'dicechess-theme': 'light', botAlgorithm: 'ashby' },
			games: [
				makeGame('game-synced-1', 'synced', '2026-12-16T10:00:00Z', 1, -1),
				makeGame('game-extra-2', 'pending', '2026-12-16T12:00:00Z'),
			],
		});

		await page.goto(`${OLD_AUTO}/games`);
		await expect(page).toHaveURL(`${NEW_PLAY}/games`);
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		const afterRepeat = await readOriginState(page);
		expect(afterRepeat.theme).toBe('dark');
		expect(afterRepeat.games.map((g) => g.id).sort()).toEqual([
			'game-extra-2',
			'game-pending-1',
			'game-synced-1',
		]);
		expect(afterRepeat.games.find((g) => g.id === 'game-synced-1')?.result).toBe(1);
		expect(leakedRequests).toEqual([]);
	});

	test('Order 2 (new first -> old -> new): protects existing target state and applies user choice cleanly', async ({
		page,
	}) => {
		await seedOrigin(page, `${NEW_PLAY}/play`, {
			guestId: GUEST_B,
			localStorage: { 'dicechess-theme': 'dark' },
			games: [makeGame('game-new-1', 'synced', '2026-12-16T09:00:00Z')],
		});

		await seedOrigin(page, `${OLD_AUTO}/rules`, {
			guestId: GUEST_A,
			localStorage: { 'dicechess-theme': 'light' },
			games: [makeGame('game-old-1', 'synced', '2026-12-16T08:00:00Z')],
		});

		await page.goto(`${OLD_AUTO}/me`);
		await expect(page).toHaveURL(`${NEW_PLAY}/me`);

		const dialog = page.getByRole('dialog');
		await expect(dialog).toBeVisible();
		await expect(page.locator('code', { hasText: GUEST_B })).toHaveCount(0);
		// Before any click, target identity and games remain completely untouched
		const preChoice = await readOriginState(page);
		expect(preChoice.guestId).toBe(GUEST_B);
		expect(preChoice.games.map((g) => g.id)).toEqual(['game-new-1']);

		await dialog.getByRole('button', { name: /Keep current profile/i }).click();
		await expect(dialog).toBeHidden();
		const afterKeep = await readOriginState(page);
		expect(afterKeep.guestId).toBe(GUEST_B);
		expect(afterKeep.theme).toBe('dark');
		expect(afterKeep.games.map((g) => g.id).sort()).toEqual(['game-new-1', 'game-old-1']);

		// Second arrival with switch decision
		await seedOrigin(page, `${OLD_AUTO}/rules`, {
			guestId: GUEST_A,
			localStorage: { 'dicechess-theme': 'light' },
			games: [makeGame('game-old-2', 'pending', '2026-12-16T08:30:00Z')],
		});
		await page.goto(`${OLD_AUTO}/me`);
		await expect(page).toHaveURL(`${NEW_PLAY}/me`);
		await expect(page.getByRole('dialog')).toBeVisible();
		await expect(page.locator('code', { hasText: GUEST_B })).toHaveCount(0);
		await page.getByRole('button', { name: /Use profile from fortemate\.com/i }).click();
		await expect(page.getByRole('dialog')).toBeHidden();

		const afterSwitch = await readOriginState(page);
		expect(afterSwitch.guestId).toBe(GUEST_A);
		expect(afterSwitch.theme).toBe('light');
		expect(afterSwitch.games.map((g) => g.id).sort()).toEqual([
			'game-new-1',
			'game-old-1',
			'game-old-2',
		]);
		await expect(page.locator('code', { hasText: GUEST_A })).toBeVisible();
	});

	test('Cached service worker & active /practice deferral: never aborts mid-game and carries finished game after resign', async ({
		page,
		request,
	}) => {
		await request.post(`${OLD_AUTO}/__handoff_test__/mode?mode=manual`);

		await page.goto(`${OLD_AUTO}/play`, { waitUntil: 'load' });
		await page.evaluate(async () => {
			await navigator.serviceWorker.ready;
		});
		await page.reload({ waitUntil: 'load' });
		const controlled = await page.evaluate(() => Boolean(navigator.serviceWorker.controller));
		expect(controlled).toBe(true);

		await page.evaluate((id) => {
			localStorage.setItem('dicechess-play-guest-id', id);
			localStorage.setItem('dicechess-theme', 'light');
		}, GUEST_A);

		await page.getByRole('button', { name: 'Start game' }).first().click();
		await expect(page).toHaveURL(`${OLD_AUTO}/practice`);
		await expect(page.locator('cg-board')).toBeVisible();

		// Cutover happens while a /practice game is in progress and tab is SW-controlled
		await request.post(`${OLD_AUTO}/__handoff_test__/mode?mode=auto`);
		await page.evaluate(async () => {
			const reg = await navigator.serviceWorker.getRegistration();
			await reg?.update();
		});

		// Wait briefly and assert the active practice board stays open (not aborted!)
		await expect(page.getByRole('button', { name: 'Resign' })).toBeVisible();
		expect(page.url()).toBe(`${OLD_AUTO}/practice`);

		// Resign finishes the game -> writes to IndexedDB -> releases hold -> SW updates & hands off
		await page.getByRole('button', { name: 'Resign' }).click();
		await page.getByRole('button', { name: 'Press again to resign' }).click();

		await expect(page).toHaveURL(`${NEW_PLAY}/play`, { timeout: 30_000 });
		await expect(page.getByRole('heading', { name: 'Play', exact: true })).toBeVisible();
		const arrived = await readOriginState(page);
		expect(arrived.guestId).toBe(GUEST_A);
		expect(arrived.theme).toBe('light');
		expect(arrived.games.length).toBeGreaterThanOrEqual(1);
	});

	test('Manual /me transfer and oversized history omission notice', async ({ page }) => {
		const bigGames = Array.from({ length: 140 }, (_, idx) =>
			makeGame(
				`big-game-${String(idx).padStart(3, '0')}`,
				idx === 0 ? 'pending' : 'synced',
				`2026-12-${String((idx % 28) + 1).padStart(2, '0')}T10:${String(idx % 60).padStart(2, '0')}:00Z`,
				45,
				1,
				idx + 1,
			),
		);
		await seedOrigin(page, `${OLD_MANUAL}/me`, {
			guestId: GUEST_A,
			games: bigGames,
		});

		const moveButton = page.getByRole('button', { name: 'Move profile to play.fortemate.com' });
		await expect(moveButton).toBeVisible();
		await moveButton.click();

		await expect(page).toHaveURL(`${NEW_PLAY}/me`);
		await expect(page.getByText('Some older local games were not copied')).toBeVisible();
		const transferred = await readOriginState(page);
		expect(transferred.guestId).toBe(GUEST_A);
		expect(transferred.games.some((g) => g.id === 'big-game-000')).toBe(true);
		expect(transferred.games.length).toBeLessThan(140);
		expect(transferred.games.length).toBeGreaterThan(0);
	});

	test('Cutover redirects every app route with query/fragment, handles legacy aliases, keeps stayed pages, and migrates standalone PWA launches', async ({
		page,
	}) => {
		const appRoutes = [
			'/play?tab=friend#invite',
			'/practice?bot=thinkle#board',
			'/arena?view=all#top',
			'/arena/live?sort=rating#list',
			'/arena/finished?page=2#results',
			'/live/game-123?spectate=1#watch',
			'/replay/game-456?ply=12#move',
			'/games?source=local&result=win#history',
			'/games/local-789?ply=3#review',
			'/leaderboard?category=bots#rank',
			'/bots/aws/falcon-v2-0?tab=games#stats',
			'/players/RollingDice?tab=recent#profile',
			'/me?from=bookmark#account',
			'/me/bots?filter=active#list',
			'/me/admin/bots?status=pending#queue',
		];

		for (const route of appRoutes) {
			const expected = `${NEW_PLAY}${route}`;
			const seenNewUrls: string[] = [];
			const onNav = (frame: import('@playwright/test').Frame) => {
				if (frame === page.mainFrame() && frame.url().startsWith(NEW_PLAY)) {
					seenNewUrls.push(frame.url());
				}
			};
			await page.goto('about:blank');
			page.on('framenavigated', onNav);
			await page.goto(`${OLD_AUTO}${route}`);
			await expect.poll(() => seenNewUrls.includes(expected), { timeout: 10_000 }).toBe(true);
			page.off('framenavigated', onNav);
			expect(seenNewUrls).toContain(expected);
		}

		const legacyAliases: Array<[string, string]> = [
			['/lobby', '/arena/live'],
			['/bots', '/play'],
			['/live', '/play?tab=friend'],
			['/table', '/arena'],
		];
		for (const [legacyPath, expectedLanding] of legacyAliases) {
			await page.goto(`${OLD_AUTO}${legacyPath}`);
			await expect(page).toHaveURL(`${NEW_PLAY}${expectedLanding}`);
		}

		const stayedPages: Array<[string, RegExp]> = [
			['/', /Dice Chess for Fire TV/i],
			['/rules#fair-dice', /How to play Dice Chess|Rules/i],
			['/licenses#engine', /Open Source Licenses/i],
			['/reddit/terms', /Terms of Use/i],
			['/reddit/privacy', /Privacy Policy/i],
		];
		for (const [stayedPath, expectedHeading] of stayedPages) {
			await page.goto(`${OLD_AUTO}${stayedPath}`, { waitUntil: 'load' });
			expect(page.url()).toBe(`${OLD_AUTO}${stayedPath}`);
			await expect(page.locator('body')).toContainText(expectedHeading);
			await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);
		}

		// Legacy installed PWA launched at / in standalone display-mode hands off to play origin /play
		await seedOrigin(page, `${NEW_PLAY}/rules`, {});
		await seedOrigin(page, `${OLD_AUTO}/rules`, {
			guestId: GUEST_A,
			localStorage: { 'dicechess-theme': 'light' },
		});
		await page.addInitScript(() => {
			const originalMatchMedia = window.matchMedia.bind(window);
			window.matchMedia = (query: string) =>
				originalMatchMedia(query === '(display-mode: standalone)' ? 'all' : query);
		});
		await page.goto(`${OLD_AUTO}/`);
		await expect(page).toHaveURL(`${NEW_PLAY}/play`);
		await expect(page.getByRole('heading', { name: 'Play', exact: true })).toBeVisible();
		const pwaState = await readOriginState(page);
		expect(pwaState.guestId).toBe(GUEST_A);
		expect(pwaState.theme).toBe('light');
	});

	test('Returning browser with cached old service worker retires it on next visit without clearing anything', async ({
		page,
		request,
	}) => {
		await request.post(`${OLD_AUTO}/__handoff_test__/mode?mode=manual`);
		await seedOrigin(page, `${OLD_AUTO}/play`, {
			guestId: GUEST_A,
			localStorage: { 'dicechess-theme': 'light' },
			games: [makeGame('cached-sw-game-1', 'pending', '2026-12-17T08:00:00Z')],
		});
		await page.evaluate(async () => {
			await navigator.serviceWorker.ready;
		});
		await page.reload({ waitUntil: 'load' });
		expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

		// Cutover deploys: visitor opens an app address without clearing SW or storage.
		await request.post(`${OLD_AUTO}/__handoff_test__/mode?mode=auto`);
		await page.goto(`${OLD_AUTO}/arena?from=bookmark#cached`);

		await expect(page).toHaveURL(`${NEW_PLAY}/arena?from=bookmark#cached`, { timeout: 30_000 });
		const arrived = await readOriginState(page);
		expect(arrived.guestId).toBe(GUEST_A);
		expect(arrived.theme).toBe('light');
		expect(arrived.games.map((g) => g.id)).toContain('cached-sw-game-1');

		// Old origin has zero active SW registrations and zero leftover caches.
		await page.goto(`${OLD_AUTO}/rules`, { waitUntil: 'load' });
		const legacySwLeftovers = await page.evaluate(async () => ({
			registrations: (await navigator.serviceWorker.getRegistrations()).length,
			caches: (await caches.keys()).length,
		}));
		expect(legacySwLeftovers).toEqual({ registrations: 0, caches: 0 });
	});

	test('Pre-switch live seat link opens the game with that seat on play.fortemate.com', async ({
		page,
	}) => {
		const wsAttempts: Array<{ pageOrigin: string; wsUrl: string }> = [];
		await page.routeWebSocket(/127\.0\.0\.1:4181\/games\/.*\/ws/, (ws) => {
			wsAttempts.push({
				pageOrigin: new URL(page.url()).origin,
				wsUrl: ws.url(),
			});
			ws.send(
				JSON.stringify({
					Snapshot: {
						v: 1,
						state: {
							version: 2,
							dfen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1 PNB',
							activeSeat: 'Black',
							dicePending: true,
							status: { Active: {} },
							clocks: null,
							players: {
								white: { kind: 'Human', name: 'Host' },
								black: { kind: 'Human', name: null },
							},
						},
						history: [
							{
								seat: 'White',
								dice: [1, 2, 3],
								moves: ['e2e4'],
								fenAfter: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1',
							},
						],
					},
				}),
			);
		});

		await seedOrigin(page, `${OLD_AUTO}/rules`, {
			guestId: GUEST_A,
		});

		const seatPath = '/live/game-seat-42?seat=tok-seat-42&as=black#turn-4';
		await page.goto(`${OLD_AUTO}${seatPath}`);

		await expect(page).toHaveURL(`${NEW_PLAY}${seatPath}`);
		await expect(page.locator('cg-board')).toBeVisible();
		await expect(page.locator('.cg-wrap.orientation-black')).toBeVisible();
		await expect(page.getByRole('button', { name: 'Resign', exact: true })).toBeVisible();

		expect(wsAttempts.length).toBeGreaterThanOrEqual(1);
		expect(wsAttempts.every((attempt) => attempt.pageOrigin === NEW_PLAY)).toBe(true);
		const parsedWs = new URL(wsAttempts[0].wsUrl);
		expect(parsedWs.searchParams.get('token')).toBe('tok-seat-42');
		expect(parsedWs.searchParams.get('guest')).toBe('019c8e2a-7b30-7000-8000-00000000000a');
	});

	test('Storefront serves zero game/engine chunks and supports two-way navigation with play.fortemate.com', async ({
		page,
	}) => {
		const loadedJs: Array<{ url: string; body: string }> = [];
		const recordJs = async (res: import('@playwright/test').Response) => {
			if (!res.url().startsWith(OLD_AUTO) || !res.url().endsWith('.js')) return;
			try {
				loadedJs.push({ url: res.url(), body: await res.text() });
			} catch {
				// Ignore aborted prefetch/navigation responses.
			}
		};
		page.on('response', recordJs);

		for (const stayedRoute of ['/', '/rules', '/licenses']) {
			await page.goto(`${OLD_AUTO}${stayedRoute}`, { waitUntil: 'load' });
			expect(page.url()).toBe(`${OLD_AUTO}${stayedRoute}`);
		}
		page.off('response', recordJs);

		expect(loadedJs.length).toBeGreaterThan(0);
		for (const forbidden of [
			'getLegalUciMoves',
			'getLegalTurnTree',
			'applyMove',
			'cg-wrap',
			'playWithBotStore',
			'liveGameStore',
		]) {
			expect(loadedJs.some((entry) => entry.body.includes(forbidden))).toBe(false);
		}

		// Two-way links: storefront / -> Play -> storefront /
		await page.goto(`${OLD_AUTO}/`, { waitUntil: 'load' });
		await page.getByRole('link', { name: 'Play in browser' }).click();
		await expect(page).toHaveURL(`${NEW_PLAY}/play`);

		const mainNav = page.getByRole('navigation', { name: 'Main' }).first();
		await expect(mainNav.getByRole('link', { name: 'Rules' })).toHaveAttribute(
			'href',
			`${OLD_AUTO}/rules`,
		);
		const footer = page.getByRole('contentinfo', { name: 'About the site' });
		await expect(footer.getByRole('link', { name: 'How to play' })).toHaveAttribute(
			'href',
			`${OLD_AUTO}/rules`,
		);
		await expect(footer.getByRole('link', { name: 'Open source licenses' })).toHaveAttribute(
			'href',
			`${OLD_AUTO}/licenses`,
		);
		await expect(footer.getByRole('link', { name: 'Fire TV app' })).toHaveAttribute(
			'href',
			`${OLD_AUTO}/`,
		);

		await footer.getByRole('link', { name: 'Fire TV app' }).click();
		await expect(page).toHaveURL(`${OLD_AUTO}/`);
		await expect(
			page.getByRole('heading', { name: 'Dice Chess for Fire TV', level: 1 }),
		).toBeVisible();
	});

	test('Returning guest clicking play CTA from /rules preserves identity and table tab (#300)', async ({
		page,
	}) => {
		await seedOrigin(page, `${NEW_PLAY}/play`, {});
		await seedOrigin(page, `${OLD_AUTO}/rules`, {
			guestId: GUEST_A,
			localStorage: { 'dicechess-theme': 'light' },
		});
		await page.goto(`${OLD_AUTO}/rules`, { waitUntil: 'load' });
		await page.getByRole('link', { name: 'Play a human' }).click();

		await expect(page).toHaveURL(`${NEW_PLAY}/play?tab=table`);
		await expect(page.getByRole('heading', { name: 'Play', exact: true })).toBeVisible();
		await expect.poll(async () => (await readOriginState(page)).guestId).toBe(GUEST_A);
		const state = await readOriginState(page);
		expect(state.guestId).toBe(GUEST_A);
		expect(state.theme).toBe('light');
	});
});

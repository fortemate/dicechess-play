import { expect, test, type Page } from '@playwright/test';

const OLD_AUTO = 'http://localhost:4178';
const NEW_PLAY = 'http://play.localhost:4179';
const OLD_MANUAL = 'http://localhost:4180';

const GUEST_A = 'guest:019c8e2a-7b30-7000-8000-00000000000a';
const GUEST_B = 'guest:019c8e2a-7b30-7000-8000-00000000000b';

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
	await page.goto(seedUrl, { waitUntil: 'networkidle' });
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
			if (
				url.includes('guest:') ||
				url.includes('dc-handoff') ||
				referer.includes('guest:') ||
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

		await page.goto(`${OLD_AUTO}/play`, { waitUntil: 'networkidle' });
		await page.evaluate(async () => {
			await navigator.serviceWorker.ready;
		});
		await page.reload({ waitUntil: 'networkidle' });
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
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
	createGame,
	getMoves,
	getRulesVersion,
	getState,
	isLiveEnabled,
	liveGameExists,
	wsUrl,
} from './liveApi';

describe('liveApi', () => {
	beforeEach(() => vi.stubEnv('VITE_PLAY_API_URL', 'http://localhost:8080'));
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
	});

	it('isLiveEnabled reflects the configured base', () => {
		expect(isLiveEnabled()).toBe(true);
	});

	it('createGame POSTs white/black and returns the response', async () => {
		const body = {
			gameId: 'g1',
			commit: 'abc',
			tokens: [
				{ seat: 'White', token: 'tw' },
				{ seat: 'Black', token: 'tb' },
			],
		};
		const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => body });
		vi.stubGlobal('fetch', fetchMock);

		const res = await createGame('alice', 'bob');
		expect(res).toEqual(body);
		expect(fetchMock).toHaveBeenCalledWith(
			'http://localhost:8080/games',
			expect.objectContaining({ method: 'POST' }),
		);
		const init = fetchMock.mock.calls[0][1] as RequestInit;
		expect(JSON.parse(init.body as string)).toEqual({ white: 'alice', black: 'bob' });
	});

	it('createGame includes the time control when given', async () => {
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({ gameId: 'g', commit: 'c', tokens: [] }),
		});
		vi.stubGlobal('fetch', fetchMock);

		await createGame('a', 'b', { Fischer: { initialSeconds: 300, incrementSeconds: 3 } });
		const init = fetchMock.mock.calls[0][1] as RequestInit;
		expect(JSON.parse(init.body as string)).toEqual({
			white: 'a',
			black: 'b',
			timeControl: { Fischer: { initialSeconds: 300, incrementSeconds: 3 } },
		});
	});

	it('createGame omits the time control when null (unlimited)', async () => {
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({ gameId: 'g', commit: 'c', tokens: [] }),
		});
		vi.stubGlobal('fetch', fetchMock);

		await createGame('a', 'b', null);
		const init = fetchMock.mock.calls[0][1] as RequestInit;
		expect(JSON.parse(init.body as string)).toEqual({ white: 'a', black: 'b' });
	});

	it('createGame asks for the waiting phase of a game by link only when told to (#276)', async () => {
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({ gameId: 'g', commit: 'c', tokens: [] }),
		});
		vi.stubGlobal('fetch', fetchMock);

		await createGame('a', 'a', null, true);
		await createGame('a', 'a', null);
		const bodies = fetchMock.mock.calls.map(([, init]) =>
			JSON.parse((init as RequestInit).body as string),
		);
		expect(bodies).toEqual([
			{ white: 'a', black: 'a', awaitJoins: true },
			{ white: 'a', black: 'a' },
		]);
	});

	it.each([
		['a live game', { ok: true, status: 200 }, true],
		['a game the server does not know', { ok: false, status: 404 }, false],
		['a server error, which says neither', { ok: false, status: 503 }, null],
	])('liveGameExists answers for %s', async (_what, response, expected) => {
		const fetchMock = vi.fn().mockResolvedValue(response);
		vi.stubGlobal('fetch', fetchMock);

		await expect(liveGameExists('game-1')).resolves.toBe(expected);
		expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8080/games/game-1');
	});

	it('liveGameExists treats a transport failure as no answer', async () => {
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network')));
		await expect(liveGameExists('game-1')).resolves.toBeNull();
	});

	it('getState throws on a non-ok response', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404 }));
		await expect(getState('nope')).rejects.toThrow('404');
	});

	it('getMoves fetches legal turn tree from /games/{id}/moves', async () => {
		const payload = {
			version: 1,
			dfen: '8/8/8/8/8/8/8/8 w - - 0 1',
			dicePending: true,
			legalMoves: { e2e4: {} },
		};
		const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => payload });
		vi.stubGlobal('fetch', fetchMock);

		const res = await getMoves('g1');
		expect(res).toEqual(payload);
		expect(fetchMock).toHaveBeenCalledWith(
			'http://localhost:8080/games/g1/moves',
			expect.objectContaining({ signal: expect.any(AbortSignal) }),
		);
	});

	it('aborts a stalled moves request after five seconds', async () => {
		vi.useFakeTimers();
		const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
			const controller = new AbortController();
			setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), ms);
			return controller.signal;
		});
		vi.stubGlobal(
			'fetch',
			vi.fn(
				(_url, init: RequestInit) =>
					new Promise((_resolve, reject) => {
						init.signal!.addEventListener('abort', () => reject(init.signal!.reason));
					}),
			),
		);
		try {
			const result = expect(getMoves('g1')).rejects.toMatchObject({ name: 'TimeoutError' });
			expect(timeout).toHaveBeenCalledWith(5000);
			await vi.advanceTimersByTimeAsync(5000);
			await result;
		} finally {
			timeout.mockRestore();
			vi.useRealTimers();
		}
	});

	it('getMoves throws on a non-ok response', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }));
		await expect(getMoves('g1')).rejects.toThrow('500');
	});

	it('reads the resolved rules version from /health, independently of the app version', async () => {
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({ status: 'ok', version: '1.0.0', rulesVersion: '0.15.0' }),
		});
		vi.stubGlobal('fetch', fetchMock);
		expect(await getRulesVersion()).toBe('0.15.0');
		expect(fetchMock).toHaveBeenCalledWith(
			'http://localhost:8080/health',
			expect.objectContaining({ signal: expect.any(AbortSignal) }),
		);
	});

	it('treats an older health response as unknown and throws on HTTP failure', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));
		expect(await getRulesVersion()).toBeNull();
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }));
		await expect(getRulesVersion()).rejects.toThrow('503');
	});

	it('wsUrl converts the http base to ws and adds the token', () => {
		expect(wsUrl('g1', 'tok')).toBe('ws://localhost:8080/games/g1/ws?token=tok');
		expect(wsUrl('g1', null)).toBe('ws://localhost:8080/games/g1/ws');
	});

	/** play-api #285: the guest id is how a friend-by-link game gets a second player on the record —
	 * both its seats start held by the creator's id, since a friend is authorized by possessing a seat
	 * token rather than by being named.
	 */
	it('wsUrl carries the guest id alongside a seat token, and never without one', () => {
		expect(wsUrl('g1', 'tok', 'guest-uuid')).toBe(
			'ws://localhost:8080/games/g1/ws?token=tok&guest=guest-uuid',
		);
		// A spectator claims no seat, so there is nothing to identify and nothing to send.
		expect(wsUrl('g1', null, 'guest-uuid')).toBe('ws://localhost:8080/games/g1/ws');
		expect(wsUrl('g1', 'tok', null)).toBe('ws://localhost:8080/games/g1/ws?token=tok');
	});

	/** ADR 007 / rematch-v1: a spectator following a rematch chain states it. The mode goes on the
	 * wire ALONE — a seat token or guest id sent with it would be an attempt to claim a seat, and
	 * the server gives explicit spectator mode precedence over both that and the account session.
	 */
	it('wsUrl asks for explicit read-only mode and sends no credential with it', () => {
		expect(wsUrl('g1', null, null, true)).toBe('ws://localhost:8080/games/g1/ws?mode=spectator');
		expect(wsUrl('g1', 'tok', 'guest-uuid', true)).toBe(
			'ws://localhost:8080/games/g1/ws?mode=spectator',
		);
		// Not passing the flag keeps every existing caller exactly as it was.
		expect(wsUrl('g1', 'tok', 'guest-uuid')).toBe(
			'ws://localhost:8080/games/g1/ws?token=tok&guest=guest-uuid',
		);
	});

	/** Pins the escaping too: adding `guest` must not change how `token` was already encoded (a space
	 * stays `%20`, which is what switching to URLSearchParams would have silently turned into `+`).
	 */
	it('wsUrl escapes both parameters', () => {
		expect(wsUrl('g1', 'a b&c', 'x=y')).toBe(
			'ws://localhost:8080/games/g1/ws?token=a%20b%26c&guest=x%3Dy',
		);
	});

	/** #194 step 4: every game-start path must carry the session, or a signed-in player is seated as a guest
	 * and their games never reach their account (`games: 0` in production before this).
	 */
	it('createGame sends the session cookie', async () => {
		const f = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ gameId: 'g1' }) });
		vi.stubGlobal('fetch', f);
		await createGame('guest:a', 'bot:team:acme:alice');
		expect(f.mock.calls[0][1].credentials).toBe('include');
	});
});

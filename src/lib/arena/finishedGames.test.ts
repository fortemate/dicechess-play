import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/live/liveApi.js', () => ({ apiBase: () => 'http://api.test' }));

import {
	FINISHED_PAGE,
	NO_FINISHED_FILTERS,
	finishedQuery,
	isFinishedFiltered,
	listFinishedGames,
	mergePage,
	roundsOf,
	type FinishedGame,
	type FinishedGames,
} from './finishedGames';

// The body the server documents for GET /games/finished (play-api rest.md), kept verbatim: the
// mirror must read exactly this, null rating and all.
const DOCUMENTED: FinishedGames = {
	games: [
		{
			gameId: 'game-uuid',
			players: {
				white: { kind: 'Human', name: 'alphaplayer', rating: 1612.5 },
				black: { kind: 'Bot', name: 'house greedy', rating: null },
			},
			result: 'white',
			termination: 'king_captured',
			timeControl: { Fischer: { initialSeconds: 300, incrementSeconds: 3 } },
			turns: 58,
			finishedAt: '2026-11-27T10:15:30.123456Z',
		},
	],
	total: 26,
	windowDays: 7,
};

const game = (gameId: string): FinishedGame => ({ ...DOCUMENTED.games[0], gameId });

describe('finishedQuery', () => {
	it('asks for the bare listing, one page long, when no filter is set', () => {
		expect(finishedQuery(NO_FINISHED_FILTERS)).toBe(`limit=${FINISHED_PAGE}`);
	});

	it('names each filter by the parameter and the value the server documents', () => {
		const query = new URLSearchParams(
			finishedQuery({ kind: 'human', speed: 'blitz', result: 'white', query: 'alpha' }, 25),
		);
		expect(Object.fromEntries(query)).toEqual({
			players: 'human',
			category: 'blitz',
			result: 'white',
			q: 'alpha',
			limit: '25',
			offset: '25',
		});
	});

	it('sends the other values of each filter as they are', () => {
		const params = (filters: Partial<typeof NO_FINISHED_FILTERS>) =>
			new URLSearchParams(finishedQuery({ ...NO_FINISHED_FILTERS, ...filters }));
		expect(params({ kind: 'bots' }).get('players')).toBe('bots');
		expect(params({ speed: 'bullet' }).get('category')).toBe('bullet');
		expect(params({ speed: 'rapid' }).get('category')).toBe('rapid');
		expect(params({ result: 'black' }).get('result')).toBe('black');
		expect(params({ result: 'draw' }).get('result')).toBe('draw');
	});

	it('trims the search and leaves an empty one out', () => {
		expect(
			new URLSearchParams(finishedQuery({ ...NO_FINISHED_FILTERS, query: '  cedar 4 ' })).get('q'),
		).toBe('cedar 4');
		expect(finishedQuery({ ...NO_FINISHED_FILTERS, query: '   ' })).not.toContain('q=');
	});

	it('leaves the offset out on the first page', () => {
		expect(finishedQuery(NO_FINISHED_FILTERS, 0)).not.toContain('offset');
		expect(finishedQuery(NO_FINISHED_FILTERS, 50)).toContain('offset=50');
	});
});

describe('isFinishedFiltered', () => {
	it('is false for the defaults and for a search of spaces', () => {
		expect(isFinishedFiltered(NO_FINISHED_FILTERS)).toBe(false);
		expect(isFinishedFiltered({ ...NO_FINISHED_FILTERS, query: '  ' })).toBe(false);
	});

	it('is true for any one filter', () => {
		expect(isFinishedFiltered({ ...NO_FINISHED_FILTERS, kind: 'bots' })).toBe(true);
		expect(isFinishedFiltered({ ...NO_FINISHED_FILTERS, speed: 'rapid' })).toBe(true);
		expect(isFinishedFiltered({ ...NO_FINISHED_FILTERS, result: 'draw' })).toBe(true);
		expect(isFinishedFiltered({ ...NO_FINISHED_FILTERS, query: 'a' })).toBe(true);
	});
});

describe('listFinishedGames', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('reads the documented body from the documented address', async () => {
		const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => DOCUMENTED });
		vi.stubGlobal('fetch', fetchMock);

		const answer = await listFinishedGames({ ...NO_FINISHED_FILTERS, result: 'white' }, 25);

		expect(fetchMock.mock.calls[0][0]).toBe(
			'http://api.test/games/finished?result=white&limit=25&offset=25',
		);
		expect(answer).toEqual(DOCUMENTED);
		expect(answer.games[0].players.black.rating).toBeNull();
	});

	it('passes the signal on, so a superseded request can be cancelled', async () => {
		const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => DOCUMENTED });
		vi.stubGlobal('fetch', fetchMock);
		const controller = new AbortController();

		await listFinishedGames(NO_FINISHED_FILTERS, 0, controller.signal);

		expect(fetchMock.mock.calls[0][1]).toEqual({ signal: controller.signal });
	});

	it('throws on a refused request instead of reading its body as a listing', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 400 }));

		await expect(listFinishedGames(NO_FINISHED_FILTERS)).rejects.toThrow('400');
	});
});

describe('mergePage', () => {
	it('adds a page after the games on screen', () => {
		expect(mergePage([game('a'), game('b')], [game('c')]).map((g) => g.gameId)).toEqual([
			'a',
			'b',
			'c',
		]);
	});

	it('shows a game once when a later page repeats it: the listing moved between requests', () => {
		expect(mergePage([game('a'), game('b')], [game('b'), game('c')]).map((g) => g.gameId)).toEqual([
			'a',
			'b',
			'c',
		]);
	});
});

describe('roundsOf', () => {
	it('counts a turn of each side as one, like the move list of a replay', () => {
		expect(roundsOf(58)).toBe(29);
		expect(roundsOf(17)).toBe(9);
		expect(roundsOf(1)).toBe(1);
		expect(roundsOf(0)).toBe(0);
	});

	it('keeps an unknown number unknown', () => {
		expect(roundsOf(null)).toBeNull();
	});
});

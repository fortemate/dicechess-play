import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FinishedFilters, FinishedGame, FinishedGames } from './finishedGames';

const api = vi.hoisted(() => ({ listFinishedGames: vi.fn() }));
vi.mock('./finishedGames', async (original) => ({
	...(await original<typeof import('./finishedGames')>()),
	listFinishedGames: api.listFinishedGames,
}));

import { NO_FINISHED_FILTERS } from './finishedGames';
import { FinishedGamesFeed } from './finishedGamesFeed.svelte';

const game = (gameId: string) => ({ gameId }) as FinishedGame;
const page = (ids: string[], total: number): FinishedGames => ({
	games: ids.map(game),
	total,
	windowDays: 7,
});
const ids = (feed: FinishedGamesFeed) => feed.games.map((g) => g.gameId);

/** A request the test answers when it chooses to. */
function pending() {
	let resolve!: (value: FinishedGames) => void;
	let reject!: (error: Error) => void;
	const promise = new Promise<FinishedGames>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

describe('FinishedGamesFeed', () => {
	beforeEach(() => api.listFinishedGames.mockReset());

	it('reads the first page and what the server says about the whole listing', async () => {
		api.listFinishedGames.mockResolvedValue(page(['a', 'b'], 40));
		const feed = new FinishedGamesFeed();
		expect(feed.loaded).toBe(false);

		await feed.load(NO_FINISHED_FILTERS);

		expect(api.listFinishedGames).toHaveBeenCalledWith(NO_FINISHED_FILTERS, 0);
		expect(ids(feed)).toEqual(['a', 'b']);
		expect(feed.total).toBe(40);
		expect(feed.windowDays).toBe(7);
		expect(feed.loaded).toBe(true);
		expect(feed.loading).toBe(false);
		expect(feed.hasMore).toBe(true);
	});

	it('adds the next page from where the last one ended', async () => {
		api.listFinishedGames
			.mockResolvedValueOnce(page(['a', 'b'], 4))
			.mockResolvedValueOnce(page(['c', 'd'], 4));
		const feed = new FinishedGamesFeed();
		await feed.load(NO_FINISHED_FILTERS);

		await feed.more();

		expect(api.listFinishedGames).toHaveBeenLastCalledWith(NO_FINISHED_FILTERS, 2);
		expect(ids(feed)).toEqual(['a', 'b', 'c', 'd']);
		expect(feed.hasMore).toBe(false);
	});

	it('walks by what it asked for, not by the rows on screen, when a page repeats a game', async () => {
		api.listFinishedGames
			.mockResolvedValueOnce(page(['a', 'b'], 6))
			.mockResolvedValueOnce(page(['b', 'c'], 6))
			.mockResolvedValueOnce(page(['d', 'e'], 6));
		const feed = new FinishedGamesFeed();
		await feed.load(NO_FINISHED_FILTERS);
		await feed.more();
		await feed.more();

		expect(ids(feed)).toEqual(['a', 'b', 'c', 'd', 'e']);
		expect(api.listFinishedGames.mock.calls.map((call) => call[1])).toEqual([0, 2, 4]);
		expect(feed.hasMore).toBe(false);
	});

	it('stops offering more when a page comes back empty, whatever the total says', async () => {
		api.listFinishedGames.mockResolvedValueOnce(page(['a'], 3)).mockResolvedValueOnce(page([], 3));
		const feed = new FinishedGamesFeed();
		await feed.load(NO_FINISHED_FILTERS);
		await feed.more();

		expect(feed.hasMore).toBe(false);
		expect(ids(feed)).toEqual(['a']);
	});

	it('asks for nothing more when the server has nothing more', async () => {
		api.listFinishedGames.mockResolvedValue(page(['a'], 1));
		const feed = new FinishedGamesFeed();
		await feed.load(NO_FINISHED_FILTERS);

		await feed.more();

		expect(api.listFinishedGames).toHaveBeenCalledTimes(1);
	});

	it('starts again from the first page when the filters change', async () => {
		const bots: FinishedFilters = { ...NO_FINISHED_FILTERS, kind: 'bots' };
		api.listFinishedGames
			.mockResolvedValueOnce(page(['a', 'b'], 9))
			.mockResolvedValueOnce(page(['x'], 1));
		const feed = new FinishedGamesFeed();
		await feed.load(NO_FINISHED_FILTERS);

		await feed.load(bots);

		expect(api.listFinishedGames).toHaveBeenLastCalledWith(bots, 0);
		expect(ids(feed)).toEqual(['x']);
		expect(feed.total).toBe(1);
	});

	it('drops the answer to filters the visitor has since changed', async () => {
		const slow = pending();
		api.listFinishedGames.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(page(['new'], 1));
		const feed = new FinishedGamesFeed();

		const first = feed.load(NO_FINISHED_FILTERS);
		await feed.load({ ...NO_FINISHED_FILTERS, result: 'draw' });
		slow.resolve(page(['old'], 30));
		await first;

		expect(ids(feed)).toEqual(['new']);
		expect(feed.total).toBe(1);
		expect(feed.loading).toBe(false);
	});

	it('says the listing is unavailable when the first read fails, and recovers on the next', async () => {
		api.listFinishedGames
			.mockRejectedValueOnce(new Error('offline'))
			.mockResolvedValueOnce(page(['a'], 1));
		const feed = new FinishedGamesFeed();

		await feed.load(NO_FINISHED_FILTERS);
		expect(feed.unavailable).toBe(true);
		expect(feed.loaded).toBe(false);
		expect(feed.loading).toBe(false);

		await feed.load(NO_FINISHED_FILTERS);
		expect(feed.unavailable).toBe(false);
		expect(ids(feed)).toEqual(['a']);
	});

	it('keeps the games on screen when a later page fails, and lets the visitor try again', async () => {
		api.listFinishedGames
			.mockResolvedValueOnce(page(['a', 'b'], 4))
			.mockRejectedValueOnce(new Error('offline'))
			.mockResolvedValueOnce(page(['c', 'd'], 4));
		const feed = new FinishedGamesFeed();
		await feed.load(NO_FINISHED_FILTERS);

		await feed.more();
		expect(feed.unavailable).toBe(true);
		expect(ids(feed)).toEqual(['a', 'b']);
		expect(feed.hasMore).toBe(true);

		await feed.more();
		expect(feed.unavailable).toBe(false);
		expect(ids(feed)).toEqual(['a', 'b', 'c', 'd']);
		expect(api.listFinishedGames).toHaveBeenLastCalledWith(NO_FINISHED_FILTERS, 2);
	});

	it('does not start a second request for more while one is in flight', async () => {
		const slow = pending();
		api.listFinishedGames.mockResolvedValueOnce(page(['a'], 3)).mockReturnValueOnce(slow.promise);
		const feed = new FinishedGamesFeed();
		await feed.load(NO_FINISHED_FILTERS);

		const first = feed.more();
		await feed.more();
		slow.resolve(page(['b'], 3));
		await first;

		expect(api.listFinishedGames).toHaveBeenCalledTimes(2);
	});
});

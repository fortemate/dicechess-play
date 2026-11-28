import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, within } from '@testing-library/svelte';
import type { FinishedGame, FinishedResult } from '#lib/arena/finishedGames.js';
import type { PlayerKind, TimeControl } from '#lib/live/liveTypes.js';

// The finished games of Arena (#305), with the feed faked so the listing is in the test's hands.
// The wire and the paging are tested where they live (lib/arena/finishedGames.test.ts,
// finishedGamesFeed.test.ts); this file pins what the page makes of a listing: the rows and
// where they lead, the outcome in words, the controls asking the server, and what the page
// says when there is nothing to show.
const feed = vi.hoisted(() => ({
	live: true,
	games: [] as unknown[],
	total: 0,
	windowDays: 7 as number | null,
	loaded: true,
	loading: false,
	unavailable: false,
	hasMore: false,
	load: vi.fn(),
	more: vi.fn(),
}));
vi.mock('$app/paths', () => ({
	resolve: (path: string, params?: Record<string, string>) =>
		params ? path.replace('[id]', params.id) : path,
}));
vi.mock('#lib/live/liveApi.js', () => ({ isLiveEnabled: () => feed.live }));
vi.mock('#lib/arena/finishedGamesFeed.svelte.js', () => ({
	FinishedGamesFeed: class {
		games = feed.games;
		total = feed.total;
		windowDays = feed.windowDays;
		loaded = feed.loaded;
		loading = feed.loading;
		unavailable = feed.unavailable;
		hasMore = feed.hasMore;
		load = feed.load;
		more = feed.more;
	},
}));

import Page from './+page.svelte';

const blitz: TimeControl = { Fischer: { initialSeconds: 300, incrementSeconds: 3 } };
type Face = [name: string | null, kind: PlayerKind, rating?: number];
const game = (
	gameId: string,
	white: Face,
	black: Face,
	result: FinishedResult,
	over: Partial<FinishedGame> = {},
): FinishedGame => {
	const face = ([name, kind, rating]: Face) => ({ name, kind, rating: rating ?? null });
	return {
		gameId,
		players: { white: face(white), black: face(black) },
		result,
		termination: 'king_captured',
		timeControl: blitz,
		turns: 17,
		finishedAt: '2026-11-27T10:15:30.123456Z',
		...over,
	};
};

const GAMES = [
	game('g1', ['north cedar-4', 'Bot', 1510.4], ['north larch-1', 'Bot', 1467], 'white'),
	game('g2', ['PlayerOne', 'Human', 1534], ['north cedar-4', 'Bot'], 'black', {
		termination: 'timeout',
	}),
	game('g3', [null, 'Human'], ['east spruce-2', 'Bot'], 'draw', {
		termination: 'draw_agreement',
		turns: null,
		timeControl: null,
	}),
];

const mount = () => render(Page);
type View = ReturnType<typeof mount>;
const rows = (view: View) =>
	within(view.getByRole('list', { name: 'Finished games' })).getAllByRole('link');

describe('Arena finished games', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		feed.load.mockReset();
		feed.more.mockReset();
		Object.assign(feed, {
			live: true,
			games: GAMES,
			total: 40,
			windowDays: 7,
			loaded: true,
			loading: false,
			unavailable: false,
			hasMore: true,
		});
	});

	afterEach(() => {
		cleanup();
		vi.useRealTimers();
	});

	it('is the third section of Arena, marked as the current one', () => {
		const view = mount();
		const sections = within(view.getByRole('navigation', { name: 'Arena sections' }));

		expect(view.container.querySelectorAll('h1')).toHaveLength(1);
		expect(sections.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
			'/arena',
			'/arena/live',
			'/arena/finished',
		]);
		expect(
			sections.getByRole('link', { name: 'Finished' }).getAttribute('aria-current'),
		).toBeTruthy();
	});

	it('asks the server for the bare listing when it opens', () => {
		mount();

		expect(feed.load).toHaveBeenCalledTimes(1);
		expect(feed.load).toHaveBeenCalledWith({ kind: 'all', speed: 'any', result: 'any', query: '' });
	});

	it('leads every row to the replay of its game, in the order the server sent', () => {
		const view = mount();

		expect(rows(view).map((row) => row.getAttribute('href'))).toEqual([
			'/replay/g1',
			'/replay/g2',
			'/replay/g3',
		]);
	});

	it('tells the outcome in words, in the row and in what the row reads out', () => {
		const view = mount();
		const [first, second, third] = rows(view);

		expect(within(first).getByText('White won')).toBeTruthy();
		expect(first.getAttribute('aria-label')).toBe(
			'Replay of north cedar-4 against north larch-1: White won · King captured, Blitz 5 + 3',
		);
		expect(within(second).getByText('Black won')).toBeTruthy();
		expect(second.getAttribute('aria-label')).toContain('Black won ·');
		expect(within(third).getByText('Draw')).toBeTruthy();
	});

	it('marks the winner beside the name too, and both sides of a draw', () => {
		const view = mount();
		const [first, , third] = rows(view);

		expect(within(first).getAllByText('won')).toHaveLength(1);
		expect(within(first).getByText('north cedar-4').className).toContain('font-bold');
		expect(within(first).getByText('north larch-1').className).not.toContain('font-bold');
		expect(within(third).getAllByText('draw')).toHaveLength(2);
	});

	it('tags a person, names an anonymous one, and shows a rating only where the server gave one', () => {
		const view = mount();
		const [first, second, third] = rows(view);

		expect(within(second).getByText('Player')).toBeTruthy();
		expect(within(first).queryByText('Player')).toBeNull();
		expect(within(third).getByText('Anonymous player')).toBeTruthy();
		expect(within(first).getByText('1,510')).toBeTruthy();
		expect(within(second).getAllByText(/^1,\d{3}$/)).toHaveLength(1);
		expect(within(third).queryByText(/unrated/i)).toBeNull();
	});

	it('counts turns as the replay numbers them, and says when a number is not recorded', () => {
		const view = mount();
		const [first, , third] = rows(view);

		expect(within(first).getByText('9')).toBeTruthy();
		expect(within(third).getByLabelText('Not recorded')).toBeTruthy();
	});

	it('says how many games are shown, of how many, over the window the server reports', () => {
		const view = mount();

		expect(view.getByRole('status').textContent?.trim()).toBe(
			'Showing 3 of 40 games finished in the last 7 days',
		);
	});

	it('groups the digits of a large total', () => {
		feed.total = 40378;
		expect(mount().getByRole('status').textContent).toContain('Showing 3 of 40,378 games');
	});

	it('words a window of one day in the singular, and none before the server has said', () => {
		feed.windowDays = 1;
		expect(mount().getByRole('status').textContent).toContain('in the last day');
		cleanup();

		feed.windowDays = null;
		expect(mount().getByRole('status').textContent?.trim()).toBe('Showing 3 of 40 finished games');
	});

	it('asks the server again for each filter, keeping the others', async () => {
		const view = mount();
		feed.load.mockClear();

		await fireEvent.click(view.getByRole('button', { name: 'Bots only' }));
		expect(feed.load).toHaveBeenLastCalledWith({
			kind: 'bots',
			speed: 'any',
			result: 'any',
			query: '',
		});

		await fireEvent.change(view.getByLabelText('Speed'), { target: { value: 'blitz' } });
		await fireEvent.change(view.getByLabelText('Result'), { target: { value: 'draw' } });
		expect(feed.load).toHaveBeenLastCalledWith({
			kind: 'bots',
			speed: 'blitz',
			result: 'draw',
			query: '',
		});
		expect(view.getByRole('button', { name: 'Bots only' }).getAttribute('aria-pressed')).toBe(
			'true',
		);
	});

	it('waits for the typing to pause before it searches, so a word is one request', async () => {
		const view = mount();
		feed.load.mockClear();
		const search = view.getByLabelText('Find a bot or player');

		await fireEvent.input(search, { target: { value: 'ced' } });
		await fireEvent.input(search, { target: { value: 'cedar' } });
		expect(feed.load).not.toHaveBeenCalled();

		vi.advanceTimersByTime(300);
		expect(feed.load).toHaveBeenCalledTimes(1);
		expect(feed.load.mock.calls[0][0].query).toBe('cedar');
	});

	it('asks at once when another control changes while a search is waiting', async () => {
		const view = mount();
		feed.load.mockClear();

		await fireEvent.input(view.getByLabelText('Find a bot or player'), {
			target: { value: 'cedar' },
		});
		await fireEvent.click(view.getByRole('button', { name: 'With a human' }));
		vi.advanceTimersByTime(300);

		expect(feed.load).toHaveBeenCalledTimes(1);
		expect(feed.load.mock.calls[0][0]).toMatchObject({ kind: 'human', query: 'cedar' });
	});

	it('offers the next page, by what is left, and asks the feed for it', async () => {
		const view = mount();

		await fireEvent.click(view.getByRole('button', { name: 'Show 25 more' }));
		expect(feed.more).toHaveBeenCalledTimes(1);
		cleanup();

		feed.total = 5;
		expect(mount().getByRole('button', { name: 'Show 2 more' })).toBeTruthy();
	});

	it('offers no more when the server has no more', () => {
		feed.hasMore = false;
		feed.total = 3;
		const view = mount();

		expect(view.queryByRole('button', { name: /Show \d+ more/ })).toBeNull();
	});

	it('says no game finished when the bare listing is empty, without offering to clear filters', () => {
		Object.assign(feed, { games: [], total: 0, hasMore: false });
		const view = mount();

		expect(view.getByText('No game has finished in this period.')).toBeTruthy();
		expect(view.queryByRole('button', { name: 'Clear the filters' })).toBeNull();
		expect(view.queryByRole('list', { name: 'Finished games' })).toBeNull();
	});

	it('says nothing matches when filters empty the listing, and clears them on request', async () => {
		const view = mount();
		await fireEvent.click(view.getByRole('button', { name: 'Bots only' }));
		cleanup();
		// The page keeps its filters in itself; a fresh mount with an empty answer and a filter set.
		Object.assign(feed, { games: [], total: 0, hasMore: false });
		const empty = mount();
		await fireEvent.change(empty.getByLabelText('Result'), { target: { value: 'draw' } });
		feed.load.mockClear();

		expect(empty.getByText('No finished game matches these filters.')).toBeTruthy();
		await fireEvent.click(empty.getByRole('button', { name: 'Clear the filters' }));
		expect(feed.load).toHaveBeenLastCalledWith({
			kind: 'all',
			speed: 'any',
			result: 'any',
			query: '',
		});
	});

	it('shows that it is loading before the first answer', () => {
		Object.assign(feed, { loaded: false, loading: true, games: [] });
		const view = mount();

		expect(view.getByRole('status').textContent).toContain('Loading the games');
		expect(view.queryByRole('list', { name: 'Finished games' })).toBeNull();
	});

	it('says the server cannot be reached and lets the visitor try again', async () => {
		Object.assign(feed, { loaded: false, unavailable: true, games: [] });
		const view = mount();
		feed.load.mockClear();

		expect(view.getByRole('alert')).toBeTruthy();
		await fireEvent.click(view.getByRole('button', { name: 'Try again' }));
		expect(feed.load).toHaveBeenCalledTimes(1);
	});

	it('keeps the rows on screen when a later page fails', () => {
		feed.unavailable = true;
		const view = mount();

		expect(view.getByRole('alert')).toBeTruthy();
		expect(rows(view)).toHaveLength(3);
		expect(view.queryByRole('button', { name: 'Try again' })).toBeNull();
		expect(view.getByRole('button', { name: 'Show 25 more' })).toBeTruthy();
	});

	it('asks for nothing in a build without a play server, and says why', () => {
		feed.live = false;
		const view = mount();

		expect(feed.load).not.toHaveBeenCalled();
		expect(view.queryByLabelText('Speed')).toBeNull();
		expect(view.getByRole('navigation', { name: 'Arena sections' })).toBeTruthy();
	});
});

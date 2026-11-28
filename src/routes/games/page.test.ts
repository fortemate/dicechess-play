import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, within } from '@testing-library/svelte';
import type { PlayerGame, PlayerOpponent } from '#lib/games/gamesApi.js';
import type { LocalGameRecord } from '#lib/localGamesDB.js';

/*
 * My games (#302): one list for the games the server recorded and the games saved on the device.
 * The stores are stand-ins here, plain objects the page reads once: what they load and how they
 * page is their own suites' business (`playerGamesStore.test.ts`, `gameHistoryPagination.test.ts`).
 * This suite pins what the page makes of them: the rows, where each leads, the head-to-head card,
 * the counts, and what the page says when a source fails or holds nothing.
 *
 * Named `page.test.ts`, not `+page.test.ts`: a leading `+` marks a SvelteKit route file.
 */
vi.mock('$app/paths', () => ({
	resolve: (path: string, params?: Record<string, string>) => {
		const filled = params ? path.replace('[id]', params.id) : path;
		return filled.startsWith('/') ? filled : `/${filled}`;
	},
}));
const pageState = vi.hoisted(() => ({ url: new URL('http://site.test/games') }));
vi.mock('$app/state', () => ({ page: pageState }));
const goto = vi.hoisted(() => vi.fn());
vi.mock('$app/navigation', () => ({ goto }));

const stores = vi.hoisted(() => {
	const games = () => ({
		games: [] as unknown[],
		error: null as string | null,
		hasMore: false,
		loading: false,
		reset: vi.fn(),
		load: vi.fn(),
		loadMore: vi.fn(),
	});
	const opponents = () => ({ opponents: [] as unknown[], loaded: true, load: vi.fn() });
	return {
		local: { games: [] as unknown[], loaded: true, error: null as string | null, load: vi.fn() },
		guestGames: games(),
		myGames: games(),
		guestOpponents: opponents(),
		myOpponents: opponents(),
		auth: { status: 'signed-out' },
		live: { enabled: true },
	};
});
vi.mock('#lib/stores/localGamesStore.svelte.js', () => ({ localGamesStore: stores.local }));
vi.mock('#lib/stores/playerGamesStore.svelte.js', () => ({
	playerGamesStore: stores.guestGames,
	myGamesStore: stores.myGames,
}));
vi.mock('#lib/stores/playerOpponentsStore.svelte.js', () => ({
	playerOpponentsStore: stores.guestOpponents,
	myOpponentsStore: stores.myOpponents,
}));
vi.mock('#lib/authStore.svelte.js', () => ({ authStore: stores.auth }));
vi.mock('#lib/live/liveApi.js', () => ({ isLiveEnabled: () => stores.live.enabled }));

import GamesPage from './+page.svelte';

const LOCAL: LocalGameRecord = {
	id: 'local-1',
	bot_id: 'bot:greedy',
	player_color: 'WHITE',
	result: 1,
	start_time: '2026-11-27T11:05:00Z',
	sync_status: 'pending',
	moves_history: [],
	end_reason: 'mate',
};
const LIVE: PlayerGame = {
	gameId: 'game-1',
	seat: 'Black',
	opponent: { kind: 'Bot', name: 'north cedar-4', rating: 1510.4 },
	result: 'loss',
	rated: true,
	termination: 'king_captured',
	timeControl: 'Fischer(300,3)',
	finishedAt: '2026-11-27T14:20:00Z',
};
const OPPONENT: PlayerOpponent = {
	opponent: { kind: 'Bot', name: 'north cedar-4' },
	team: 'north',
	botName: 'cedar-4',
	games: 18,
	wins: 11,
	draws: 0,
	losses: 7,
	lastPlayedAt: '2026-11-27T14:20:00Z',
};

const at = (query: string) => {
	pageState.url = new URL(`http://site.test/games${query}`);
};
const mount = () => render(GamesPage);
type View = ReturnType<typeof mount>;
const list = (view: View) => within(view.getByRole('region', { name: 'Your games' }));

describe('My games', () => {
	beforeEach(() => {
		at('');
		goto.mockReset();
		stores.local.games = [LOCAL];
		stores.local.loaded = true;
		stores.local.error = null;
		Object.assign(stores.guestGames, {
			games: [LIVE],
			error: null,
			hasMore: false,
			loading: false,
		});
		stores.guestOpponents.opponents = [OPPONENT];
		stores.guestOpponents.loaded = true;
		stores.live.enabled = true;
		stores.auth.status = 'signed-out';
	});

	afterEach(() => cleanup());

	it('lists both sources as one list, newest first, each row leading to its own replay', () => {
		const view = mount();
		const links = list(view).getAllByRole('link');

		expect(links.map((link) => link.getAttribute('href'))).toEqual([
			'/replay/game-1',
			'/games/local-1',
		]);
		expect(view.container.querySelectorAll('h1')).toHaveLength(1);
	});

	it('tells the result of every row in a word, and reads a row out in full', () => {
		const view = mount();
		const [online, device] = list(view).getAllByRole('link');

		expect(within(online).getByText('Lost')).toBeTruthy();
		expect(within(device).getByText('Won')).toBeTruthy();
		expect(online.getAttribute('aria-label')).toContain('Lost against north cedar-4');
		expect(online.getAttribute('aria-label')).toContain('Black · King captured');
		expect(online.getAttribute('aria-label')).toContain('Rated');
		expect(device.getAttribute('aria-label')).toContain('Won against Greedy');
		expect(device.getAttribute('aria-label')).toContain('Practice');
	});

	it('says that a device game has not reached the server yet', () => {
		const view = mount();
		expect(list(view).getByText('Saving…')).toBeTruthy();
	});

	it('counts each source and the whole, from the device list and the opponents summary', () => {
		const view = mount();

		expect(view.getByRole('button', { name: 'All 19' })).toBeTruthy();
		expect(view.getByRole('button', { name: 'Online 18' })).toBeTruthy();
		expect(view.getByRole('button', { name: 'This device 1' })).toBeTruthy();
		expect(view.getByText('18 online and 1 on this device.')).toBeTruthy();
		expect(view.getByRole('status').textContent).toContain('Showing 2 of 19');
	});

	it('claims no totals while the opponents summary is missing: it is not "no online games"', () => {
		// Still loading, or failed: the list of online games may well have arrived without it.
		stores.guestOpponents.opponents = [];
		stores.guestOpponents.loaded = false;
		const view = mount();

		expect(list(view).getAllByRole('link')).toHaveLength(2);
		expect(view.getByRole('button', { name: 'Online' })).toBeTruthy();
		expect(view.queryByRole('button', { name: /Online 0/ })).toBeNull();
		expect(view.queryByText(/0 online/)).toBeNull();
		expect(view.getByRole('status').textContent?.trim()).toBe('Showing 2 games');
	});

	it('counts a build without a play server exactly: it has no online half', () => {
		stores.live.enabled = false;
		stores.guestOpponents.opponents = [];
		stores.guestOpponents.loaded = false;
		stores.guestGames.games = [];
		const view = mount();

		expect(view.getByRole('button', { name: 'All 1' })).toBeTruthy();
		expect(view.getByRole('button', { name: 'Online 0' })).toBeTruthy();
		expect(view.getByRole('status').textContent).toContain('Showing 1 of 1');
	});

	it('writes a filter into the address instead of filtering in place', async () => {
		const view = mount();

		await fireEvent.click(view.getByRole('button', { name: 'Lost' }));
		expect(goto).toHaveBeenLastCalledWith('/games?result=loss', { reset: false });

		await fireEvent.click(view.getByRole('button', { name: 'This device 1' }));
		expect(goto).toHaveBeenLastCalledWith('/games?source=device', { reset: false });
	});

	it('shows only the device games when the address asks for them', () => {
		at('?source=device');
		const view = mount();

		expect(
			list(view)
				.getAllByRole('link')
				.map((link) => link.getAttribute('href')),
		).toEqual(['/games/local-1']);
		// Not an exact denominator for a source-only filter, so none is claimed.
		expect(view.getByRole('status').textContent?.trim()).toBe('Showing 1 game');
	});

	it('asks the server for the opponent and the result of the address', () => {
		at('?vs=north/cedar-4&result=win');
		mount();

		expect(stores.guestGames.load).toHaveBeenLastCalledWith({ vs: 'north/cedar-4', result: 'win' });
	});

	it('shows the whole record against a chosen opponent, in numbers, and lets it be cleared', async () => {
		at('?vs=north/cedar-4&result=win');
		const view = mount();

		const card = within(view.getByRole('region', { name: /You against north cedar-4/ }));
		expect(card.getByText(/11 won · 7 lost · 0 drawn/)).toBeTruthy();
		expect(card.getByText(/18 games/)).toBeTruthy();
		// The counts beside the sources are not exact for one opponent, so they are left out.
		expect(view.getByRole('button', { name: 'All' })).toBeTruthy();

		await fireEvent.click(view.getByRole('button', { name: 'Clear opponent' }));
		expect(goto).toHaveBeenLastCalledWith('/games?result=win', { reset: false });
	});

	it('uses the signed-in account once the session says so, never the guest record', () => {
		stores.auth.status = 'signed-in';
		stores.myGames.games = [{ ...LIVE, gameId: 'mine-1' }];
		const view = mount();

		expect(list(view).getAllByRole('link')[0].getAttribute('href')).toBe('/replay/mine-1');
		expect(stores.myOpponents.load).toHaveBeenCalled();
	});

	it('keeps the device games on screen and says so when the online list fails', () => {
		Object.assign(stores.guestGames, { games: [], error: 'boom' });
		const view = mount();

		expect(view.getByRole('alert').textContent).toContain('online games could not be loaded');
		expect(view.getByRole('alert').textContent).not.toContain('boom');
		expect(list(view).getAllByRole('link')).toHaveLength(1);
	});

	it('offers a first game to a visitor who has played none', () => {
		stores.local.games = [];
		stores.guestGames.games = [];
		stores.guestOpponents.opponents = [];
		const view = mount();

		expect(view.getByText('You have not played any games yet.')).toBeTruthy();
		expect(view.getByRole('link', { name: 'Play your first game' }).getAttribute('href')).toBe(
			'/play',
		);
		expect(view.queryByRole('region', { name: 'Your games' })).toBeNull();
	});

	it('offers to reset the filters when they match nothing', async () => {
		at('?result=draw');
		stores.guestGames.games = [];
		const view = mount();

		expect(view.getByText('No games match these filters.')).toBeTruthy();
		await fireEvent.click(view.getAllByRole('button', { name: 'Reset filters' })[0]);
		expect(goto).toHaveBeenLastCalledWith('/games', { reset: false });
	});

	it('offers more only when there is more, and fetches the next page when it must', async () => {
		const none = mount();
		expect(none.queryByRole('button', { name: /Show 25 more/ })).toBeNull();
		cleanup();

		stores.guestGames.hasMore = true;
		const more = mount();
		await fireEvent.click(more.getByRole('button', { name: 'Show 25 more' }));
		expect(stores.guestGames.loadMore).toHaveBeenCalled();
	});
});

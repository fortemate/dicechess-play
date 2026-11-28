import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
import type { FinishedGame, FinishedGames } from '#lib/arena/finishedGames.js';

// The page with the REAL feed and only the request faked. `page.test.ts` fakes the whole feed,
// and `finishedGamesFeed.test.ts` reads the feed's getters directly; neither sees whether a
// change inside the feed reaches the screen. This file does: it pins that "Show more" leaves
// when the listing ends, which depends on the feed's cursor being reactive.
vi.mock('$app/paths', () => ({
	resolve: (path: string, params?: Record<string, string>) =>
		params ? path.replace('[id]', params.id) : path,
}));
vi.mock('#lib/live/liveApi.js', () => ({
	isLiveEnabled: () => true,
	apiBase: () => 'http://api.test',
}));
const api = vi.hoisted(() => ({ listFinishedGames: vi.fn() }));
vi.mock('#lib/arena/finishedGames.js', async (original) => ({
	...(await original<typeof import('#lib/arena/finishedGames.js')>()),
	listFinishedGames: api.listFinishedGames,
}));

import Page from './+page.svelte';

const game = (gameId: string): FinishedGame => ({
	gameId,
	players: {
		white: { kind: 'Bot', name: `north ${gameId}`, rating: null },
		black: { kind: 'Bot', name: 'north larch-1', rating: null },
	},
	result: 'white',
	termination: 'king_captured',
	timeControl: { Fischer: { initialSeconds: 300, incrementSeconds: 3 } },
	turns: 17,
	finishedAt: '2026-11-27T10:15:30.123456Z',
});
const page = (ids: string[], total: number): FinishedGames => ({
	games: ids.map(game),
	total,
	windowDays: 7,
});
const more = { name: /^Show \d+ more$/ };

describe('Arena finished games, paging on screen', () => {
	beforeEach(() => api.listFinishedGames.mockReset());
	afterEach(() => cleanup());

	it('adds the next page under the first and keeps offering more while there is more', async () => {
		api.listFinishedGames
			.mockResolvedValueOnce(page(['a', 'b'], 5))
			.mockResolvedValueOnce(page(['c', 'd'], 5));
		const view = render(Page);

		await fireEvent.click(await view.findByRole('button', more));

		await waitFor(() => expect(view.getAllByRole('listitem')).toHaveLength(4));
		expect(view.getByRole('button', { name: 'Show 1 more' })).toBeTruthy();
		expect(view.getByRole('status').textContent).toContain('Showing 4 of 5');
	});

	it('takes "Show more" away when a page comes back empty, whatever the total still says', async () => {
		api.listFinishedGames
			.mockResolvedValueOnce(page(['a', 'b'], 5))
			.mockResolvedValueOnce(page([], 5));
		const view = render(Page);

		await fireEvent.click(await view.findByRole('button', more));

		await waitFor(() => expect(view.queryByRole('button', more)).toBeNull());
		expect(view.getAllByRole('listitem')).toHaveLength(2);
		expect(api.listFinishedGames).toHaveBeenCalledTimes(2);
	});

	it('takes "Show more" away when the last pages only repeat games already shown', async () => {
		api.listFinishedGames
			.mockResolvedValueOnce(page(['a', 'b'], 4))
			.mockResolvedValueOnce(page(['a', 'b'], 4));
		const view = render(Page);

		await fireEvent.click(await view.findByRole('button', more));

		await waitFor(() => expect(view.queryByRole('button', more)).toBeNull());
		expect(view.getAllByRole('listitem')).toHaveLength(2);
	});

	it('takes "Show more" away once the last page has arrived', async () => {
		api.listFinishedGames
			.mockResolvedValueOnce(page(['a', 'b'], 3))
			.mockResolvedValueOnce(page(['c'], 3));
		const view = render(Page);

		await fireEvent.click(await view.findByRole('button', more));

		await waitFor(() => expect(view.getAllByRole('listitem')).toHaveLength(3));
		expect(view.queryByRole('button', more)).toBeNull();
	});
});

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
import type { GameHistory } from '#lib/live/historyApi.js';
import type { PublicContinuation } from '#lib/live/rematchTypes.js';

/*
 * The archive's side of spectator continuation (#106). A replay URL is EXACT by contract: it shows
 * the game it names and never redirects to a rematch, however far the pair has played on. What it
 * owes the visitor is the explicit way forward, so this suite pins both halves — no navigation,
 * and a link that carries the spectator marker.
 *
 * Named `page.test.ts`, not `+page.test.ts`: a leading `+` marks a SvelteKit route file.
 *
 * Since #303 the page draws through the shared replay view. The second suite pins what this
 * route adds to it: a neutral result, the links out of the result card, sharing, and the
 * fairness card in its three states.
 */
vi.mock('$app/paths', () => ({
	resolve: (path: string, params?: Record<string, string>) =>
		params ? path.replace('[id]', params.id) : path,
}));
const pageState = vi.hoisted(() => ({ params: { id: 'game-1' } as Record<string, string> }));
vi.mock('$app/state', () => ({ page: pageState }));
const goto = vi.hoisted(() => vi.fn());
vi.mock('$app/navigation', () => ({ goto }));
vi.mock('#lib/live/liveApi', () => ({ isLiveEnabled: () => true, apiBase: () => 'http://api' }));

const stub = vi.hoisted(() => async () => ({
	default: (await import('../../live/[id]/ChildStub.test.svelte')).default,
}));
vi.mock('../../../components/MoveList.svelte', stub);
vi.mock('../../../components/lib/Chessground.svelte', stub);

const historyApi = vi.hoisted(() => ({ fetchGameHistory: vi.fn() }));
vi.mock('#lib/live/historyApi.js', () => historyApi);
vi.mock('#lib/live/ratingApi.js', () => ({
	fetchGameRatingChange: vi.fn().mockResolvedValue(null),
}));
const continuation = vi.hoisted(() => ({ getContinuation: vi.fn() }));
vi.mock('#lib/live/continuationApi.js', () => continuation);

import ReplayPage from './+page.svelte';

const HISTORY: GameHistory = {
	gameId: 'game-1',
	players: {
		white: { kind: 'Human', name: 'Player 1' },
		black: { kind: 'Human', name: 'Player 2' },
	},
	rated: false,
	timeControl: { Unlimited: {} },
	result: 1,
	termination: 'king_captured',
	finishedAt: '2026-09-07T12:00:00Z',
	initialDfen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1 -',
	turns: [],
	fairness: { commit: 'c0ffee', seed: null, clientSeeds: null },
};

const publicState = (over: Partial<PublicContinuation>): PublicContinuation => ({
	sourceGameId: 'game-1',
	serverNow: '2026-09-07T12:00:00Z',
	phase: 'waiting',
	...over,
});

describe('replay page — archive entry stays exact', () => {
	beforeEach(() => {
		goto.mockReset();
		historyApi.fetchGameHistory.mockReset().mockResolvedValue(HISTORY);
		continuation.getContinuation.mockReset().mockResolvedValue(publicState({ phase: 'waiting' }));
	});

	afterEach(() => cleanup());

	it('offers the current game explicitly, in spectator mode, without navigating', async () => {
		continuation.getContinuation.mockImplementation(async (id: string) =>
			id === 'game-1'
				? publicState({ phase: 'matched', nextGameId: 'game-2' })
				: publicState({ sourceGameId: id, phase: 'waiting' }),
		);

		const { findByRole } = render(ReplayPage);

		const link = await findByRole('link', { name: /watch the current game/i });
		expect(link.getAttribute('href')).toBe('/live/game-2?spectate=1');
		expect(goto).not.toHaveBeenCalled();
	});

	it('walks the whole chain, so the offer points at the newest game', async () => {
		const chain: Record<string, PublicContinuation> = {
			'game-1': publicState({ phase: 'matched', nextGameId: 'game-2' }),
			'game-2': publicState({ sourceGameId: 'game-2', phase: 'matched', nextGameId: 'game-3' }),
			'game-3': publicState({ sourceGameId: 'game-3', phase: 'waiting' }),
		};
		continuation.getContinuation.mockImplementation(async (id: string) => chain[id]);

		const { findByRole } = render(ReplayPage);

		const link = await findByRole('link', { name: /watch the current game/i });
		expect(link.getAttribute('href')).toBe('/live/game-3?spectate=1');
	});

	it('offers nothing when the game never continued', async () => {
		const { queryByRole, findByText } = render(ReplayPage);

		await findByText(/king captured/i);
		await waitFor(() => expect(continuation.getContinuation).toHaveBeenCalledWith('game-1'));
		expect(queryByRole('link', { name: /watch the current game/i })).toBeNull();
	});

	it('stays silent when the continuation cannot be read — the replay is the point', async () => {
		continuation.getContinuation.mockRejectedValue(new Error('offline'));

		const { queryByRole, findByText } = render(ReplayPage);

		await findByText(/king captured/i);
		expect(queryByRole('link', { name: /watch the current game/i })).toBeNull();
	});

	it('renders fallback for an unmapped termination', async () => {
		historyApi.fetchGameHistory.mockResolvedValue({
			...HISTORY,
			termination: 'some_future_wire_enum',
		});

		const { findByText } = render(ReplayPage);

		expect(await findByText(/game ended/i)).toBeTruthy();
	});

	it('labels the recorded rules preset and Chess960 position in the replay', async () => {
		historyApi.fetchGameHistory.mockResolvedValue({
			...HISTORY,
			gameRules: {
				presetId: 'dice-chess-960',
				profile: 'dicechesscom',
				layout: 'chess960',
				rollPolicy: 'standard',
				revision: 1,
				initialDfen: HISTORY.initialDfen,
				scharnaglNumber: 518,
			},
		});
		const { findByText } = render(ReplayPage);
		expect(await findByText(/Chess960 position 518/)).toBeTruthy();
	});
});

describe('replay page — what a game on the server shows', () => {
	const withBot: GameHistory = {
		...HISTORY,
		players: {
			white: { kind: 'Human', name: 'PlayerOne', rating: 1526.4 },
			black: { kind: 'Bot', name: 'north cedar-4', rating: 1510 },
		},
		timeControl: { Fischer: { initialSeconds: 300, incrementSeconds: 3 } },
	};

	beforeEach(() => {
		historyApi.fetchGameHistory.mockReset().mockResolvedValue(withBot);
		continuation.getContinuation.mockReset().mockResolvedValue(publicState({ phase: 'waiting' }));
	});

	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
	});

	it('names the winner instead of saying "you": the history has no requester in it', async () => {
		const view = render(ReplayPage);

		expect((await view.findByRole('heading', { level: 2, name: 'PlayerOne won' })).id).toBe(
			'replay-result',
		);
		expect(view.getByRole('heading', { level: 1 }).textContent).toContain(
			'PlayerOne vs north cedar-4',
		);
		expect(view.queryByText(/you won|you lost/i)).toBeNull();
	});

	it('calls a nameless seat by its colour', async () => {
		historyApi.fetchGameHistory.mockResolvedValue({
			...withBot,
			result: -1,
			players: { white: withBot.players.white, black: { kind: 'Human', name: null } },
		});
		const view = render(ReplayPage);

		expect(await view.findByRole('heading', { level: 2, name: 'Black won' })).toBeTruthy();
	});

	it('offers to challenge a bot of the game, preselected on Play', async () => {
		const view = render(ReplayPage);

		const link = await view.findByRole('link', { name: 'Challenge north cedar-4' });
		expect(link.getAttribute('href')).toBe('/play?bot=north%20cedar-4');
		expect(view.queryByRole('link', { name: 'Play a game' })).toBeNull();
	});

	it('offers a plain way to Play when no seat is a bot', async () => {
		historyApi.fetchGameHistory.mockResolvedValue(HISTORY);
		const view = render(ReplayPage);

		expect((await view.findByRole('link', { name: 'Play a game' })).getAttribute('href')).toBe(
			'/play',
		);
		expect(view.queryByRole('link', { name: /challenge/i })).toBeNull();
	});

	it('copies the address of the replay and says so', async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		vi.stubGlobal('navigator', { clipboard: { writeText } });
		const view = render(ReplayPage);

		await fireEvent.click(await view.findByRole('button', { name: 'Share' }));

		expect(writeText).toHaveBeenCalledWith(window.location.href);
		expect(await view.findByRole('button', { name: 'Link copied' })).toBeTruthy();
	});

	it('shows the address to copy by hand when the clipboard refuses', async () => {
		vi.stubGlobal('navigator', {
			clipboard: { writeText: vi.fn().mockRejectedValue(new Error()) },
		});
		const view = render(ReplayPage);

		await fireEvent.click(await view.findByRole('button', { name: 'Share' }));

		const field = (await view.findByLabelText(/could not be copied/i)) as HTMLInputElement;
		expect(field.value).toBe(window.location.href);
		expect(field.readOnly).toBe(true);
	});

	it('keeps the seeds folded away until asked for, each with its own copy button', async () => {
		historyApi.fetchGameHistory.mockResolvedValue({
			...withBot,
			fairness: { commit: 'c0ffee', seed: 'beef', clientSeeds: { white: 'aa', black: 'bb' } },
		});
		const view = render(ReplayPage);

		await view.findByRole('heading', { name: 'The seeds of this game are published' });
		expect(view.container.querySelector('details')?.hasAttribute('open')).toBe(false);
		expect(view.getByText('c0ffee')).toBeTruthy();
		for (const what of ['Server seed', 'White seed', 'Black seed']) {
			expect(view.getByRole('button', { name: `Copy the ${what}` })).toBeTruthy();
		}
	});

	it('claims no reveal while the seed is still withheld', async () => {
		const view = render(ReplayPage);

		await view.findByRole('heading', { name: 'The commitment is published' });
		expect(view.container.querySelector('details')).toBeNull();
		expect(view.queryByRole('button', { name: /copy the/i })).toBeNull();
	});

	it('says so when the game has no fairness record at all', async () => {
		historyApi.fetchGameHistory.mockResolvedValue({
			...withBot,
			fairness: { commit: null, seed: 'beef', clientSeeds: { white: 'aa', black: 'bb' } },
		});
		const view = render(ReplayPage);

		expect(await view.findByText('Fairness details are not available for this game.')).toBeTruthy();
		expect(view.queryByText('beef')).toBeNull();
	});

	it('tells a missing history from a failed request', async () => {
		historyApi.fetchGameHistory.mockResolvedValue(null);
		const missing = render(ReplayPage);
		expect(await missing.findByText('History is not available for this game.')).toBeTruthy();
		expect(missing.queryByRole('alert')).toBeNull();
		cleanup();

		historyApi.fetchGameHistory.mockRejectedValue(new Error('offline'));
		const failed = render(ReplayPage);
		expect((await failed.findByRole('alert')).textContent).toContain('could not be loaded');
	});
});

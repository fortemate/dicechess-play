import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import type { LocalGameRecord } from '#lib/localGamesDB.js';

/*
 * The replay of a game saved on the device (#303). It draws through the shared replay view;
 * this suite pins what the route adds: a result that speaks to the visitor, the facts of a
 * practice game, and the absence of everything a device game does not have (ratings, the
 * fairness of server dice, a public link).
 *
 * Named `page.test.ts`, not `+page.test.ts`: a leading `+` marks a SvelteKit route file.
 */
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));
const pageState = vi.hoisted(() => ({ params: { id: 'local-1' } as Record<string, string> }));
vi.mock('$app/state', () => ({ page: pageState }));

const stub = vi.hoisted(() => async () => ({
	default: (await import('../../live/[id]/ChildStub.test.svelte')).default,
}));
vi.mock('../../../components/MoveList.svelte', stub);
vi.mock('../../../components/lib/Chessground.svelte', async () => ({
	default: (await import('../../../components/ReplayBoardStub.test.svelte')).default,
}));

const db = vi.hoisted(() => ({ getLocalGame: vi.fn() }));
vi.mock('#lib/localGamesDB.js', () => db);
const history = vi.hoisted(() => ({ reconstructHistoryMap: vi.fn() }));
vi.mock('#lib/history/reconstructHistory.js', () => history);

import GamePage from './+page.svelte';

const RECORD: LocalGameRecord = {
	id: 'local-1',
	bot_id: 'bot:greedy',
	player_color: 'BLACK',
	result: -1,
	start_time: '2026-11-27T11:05:00Z',
	sync_status: 'synced',
	moves_history: [],
	end_reason: 'mate',
	time_limit: null,
	time_bonus: null,
};

const state = (fen: string) => ({ fen, active_color: 'w', dices: [], gameMoveHistoryMove: null });

describe('game page — a game saved on the device', () => {
	beforeEach(() => {
		db.getLocalGame.mockReset().mockResolvedValue(RECORD);
		history.reconstructHistoryMap.mockReset().mockReturnValue({
			historyMap: { '0': state('start'), '1': state('next') },
			maxMoveIndex: 1,
		});
	});

	afterEach(() => cleanup());

	it('speaks to the visitor and seats them at the bottom, in the colour they played', async () => {
		const view = render(GamePage);

		expect(await view.findByRole('heading', { level: 2, name: 'You won' })).toBeTruthy();
		expect(view.getByRole('heading', { level: 1 }).textContent).toContain('Greedy vs You');
		expect(view.getByTestId('board').getAttribute('data-orientation')).toBe('black');
	});

	it('says how it ended, when, against whom and on what clock', async () => {
		db.getLocalGame.mockResolvedValue({ ...RECORD, time_limit: 5, time_bonus: 3 });
		const view = render(GamePage);

		await view.findByRole('heading', { level: 2 });
		const facts = view.container.querySelector('dl')?.textContent ?? '';
		expect(facts).toContain('Opponent');
		expect(facts).toContain('Greedy');
		expect(facts).toContain('5 + 3');
		expect(view.getByText('Practice')).toBeTruthy();
	});

	it('says there was no clock instead of showing an empty one', async () => {
		const view = render(GamePage);

		await view.findByRole('heading', { level: 2 });
		expect(view.container.querySelector('dl')?.textContent).toContain('No clock');
	});

	it('gives the length in turns, and none for a game without recorded moves', async () => {
		const played = render(GamePage);
		await played.findByRole('heading', { level: 2 });
		expect(played.container.querySelector('dl')?.textContent).toContain('Length');
		cleanup();

		// An empty history still has its starting position, which is not a turn.
		history.reconstructHistoryMap.mockReturnValue({
			historyMap: { '0': state('start') },
			maxMoveIndex: 0,
		});
		const empty = render(GamePage);
		await empty.findByRole('heading', { level: 2 });
		expect(empty.container.querySelector('dl')?.textContent).not.toContain('Length');
		expect(empty.getByText('No moves were recorded for this game.')).toBeTruthy();
	});

	it('shows the saved Chess960 start and preset even without any recorded turns', async () => {
		const initialDfen = 'bqnnrkrb/pppppppp/8/8/8/8/PPPPPPPP/BQNNRKRB w KQkq - 0 1';
		const gameRules = {
			preset_id: 'opening-pawn-960',
			profile: 'dicechesscom',
			layout: 'chess960',
			roll_policy: 'opening-pawn',
			revision: 1,
			initial_dfen: initialDfen,
			scharnagl_number: 3,
		};
		db.getLocalGame.mockResolvedValue({ ...RECORD, game_rules: gameRules });
		history.reconstructHistoryMap.mockReturnValue({
			historyMap: { '0': state(initialDfen) },
			maxMoveIndex: 0,
		});
		const view = render(GamePage);

		expect((await view.findByTestId('board')).getAttribute('data-fen')).toBe(initialDfen);
		expect(view.getByText(/Chess960 position 3 with guaranteed opening pawn/)).toBeTruthy();
		expect(view.getByText('No moves were recorded for this game.')).toBeTruthy();
		expect(history.reconstructHistoryMap).toHaveBeenCalledWith([], gameRules);
	});

	it('has no rating, no fairness card and nothing to share, and says where the game lives', async () => {
		const view = render(GamePage);

		await view.findByRole('heading', { level: 2 });
		expect(view.getByText('Saved in this browser only. It has no public link.')).toBeTruthy();
		expect(view.queryByRole('button', { name: 'Share' })).toBeNull();
		expect(view.queryByText(/provably fair/i)).toBeNull();
		expect(view.queryByText(/rating/i)).toBeNull();
	});

	it('offers the same bot again, preselected on Play', async () => {
		const view = render(GamePage);

		const link = await view.findByRole('link', { name: 'Play Greedy again' });
		expect(link.getAttribute('href')).toBe('/play?bot=greedy');
	});

	it('says so when the game is not on this device, under the page heading', async () => {
		db.getLocalGame.mockResolvedValue(undefined);
		const view = render(GamePage);

		expect(await view.findByText('That game is not on this device.')).toBeTruthy();
		expect(view.container.querySelectorAll('h1')).toHaveLength(1);
		expect(view.getByRole('link', { name: 'Back to my games' }).getAttribute('href')).toBe(
			'/games',
		);
	});
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRawSnippet } from 'svelte';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import type { BotMoveHistoryState } from '#lib/playWithBot/playWithBotHistory.svelte.js';

/*
 * The shared replay view (#303). It owns what belongs to looking at a replay: the position
 * being viewed, the side at the bottom and the keys that step through the game. These tests pin
 * those three; what a route puts into the result card is the route's to test.
 */
vi.mock('./lib/Chessground.svelte', async () => ({
	default: (await import('./ReplayBoardStub.test.svelte')).default,
}));
vi.mock('./MoveList.svelte', async () => ({
	default: (await import('../routes/live/[id]/ChildStub.test.svelte')).default,
}));

import ReplayView from './ReplayView.svelte';

const position = (fen: string, from?: string, to?: string): BotMoveHistoryState =>
	({
		fen,
		active_color: 'w',
		dices: [],
		gameMoveHistoryMove: from ? { from, to } : null,
	}) as BotMoveHistoryState;

const HISTORY: Record<string, BotMoveHistoryState> = {
	'0': position('start'),
	'1': position('after-1', 'e2', 'e4'),
	'2': position('after-2', 'e7', 'e5'),
	'3': position('after-3', 'g1', 'f3'),
};

const card = createRawSnippet(() => ({ render: () => '<p data-testid="result">result card</p>' }));

const props = (over: Record<string, unknown> = {}) => ({
	backHref: '/games',
	backLabel: 'My games',
	white: { name: 'PlayerOne', bot: false, sub: 'White', href: '/players/PlayerOne' },
	black: { name: 'cedar-4', bot: true, sub: 'Black', rating: 1510 },
	meta: 'Blitz 5 + 3 · 27 Nov 2026',
	historyMap: HISTORY,
	maxMoveIndex: 3,
	gameKey: 'game-1',
	result: card,
	...over,
});

const mount = (over: Record<string, unknown> = {}) => render(ReplayView, props(over));
type View = ReturnType<typeof mount>;

const fen = (view: View) => view.getByTestId('board').getAttribute('data-fen');
const side = (view: View) => view.getByTestId('board').getAttribute('data-orientation');
const names = (view: View) =>
	Array.from(view.container.querySelectorAll('section b, section a'))
		.map((el) => el.textContent?.trim())
		.filter((text) => text === 'PlayerOne' || text === 'cedar-4');

afterEach(() => cleanup());

describe('replay view', () => {
	it('names both players in the one heading and links back', () => {
		const view = mount();

		expect(view.container.querySelectorAll('h1')).toHaveLength(1);
		expect(view.getByRole('heading', { level: 1 }).textContent).toContain('PlayerOne vs cedar-4');
		expect(view.getByRole('link', { name: 'My games' }).getAttribute('href')).toBe('/games');
		expect(view.getByText('Blitz 5 + 3 · 27 Nov 2026')).toBeTruthy();
	});

	it('opens on the first position and steps with the buttons', async () => {
		const view = mount();
		expect(fen(view)).toBe('start');

		await fireEvent.click(view.getByRole('button', { name: /next/i }));
		expect(fen(view)).toBe('after-1');

		await fireEvent.click(view.getByRole('button', { name: /last/i }));
		expect(fen(view)).toBe('after-3');

		await fireEvent.click(view.getByRole('button', { name: /previous/i }));
		expect(fen(view)).toBe('after-2');

		await fireEvent.click(view.getByRole('button', { name: /first/i }));
		expect(fen(view)).toBe('start');
	});

	it('steps with the arrow keys, Home and End, and stops at both ends', async () => {
		const view = mount();

		await fireEvent.keyDown(window, { key: 'ArrowLeft' });
		expect(fen(view)).toBe('start');

		await fireEvent.keyDown(window, { key: 'ArrowRight' });
		await fireEvent.keyDown(window, { key: 'ArrowRight' });
		expect(fen(view)).toBe('after-2');

		await fireEvent.keyDown(window, { key: 'End' });
		await fireEvent.keyDown(window, { key: 'ArrowRight' });
		expect(fen(view)).toBe('after-3');
		expect(view.getByTestId('board').getAttribute('data-last-move')).toBe('g1 f3');

		await fireEvent.keyDown(window, { key: 'Home' });
		expect(fen(view)).toBe('start');
		expect(view.getByTestId('board').getAttribute('data-last-move')).toBe('');
	});

	it('leaves the keys to a form control the visitor is typing in', async () => {
		const view = mount();
		const input = document.createElement('input');
		document.body.append(input);
		input.focus();

		await fireEvent.keyDown(window, { key: 'ArrowRight' });
		expect(fen(view)).toBe('start');

		input.remove();
	});

	it('puts White at the bottom unless the route says otherwise', () => {
		expect(side(mount())).toBe('white');
		cleanup();
		expect(side(mount({ orientation: 'black' }))).toBe('black');
	});

	it('turns the board round, and the player strips follow', async () => {
		const view = mount();
		expect(names(view)).toEqual(['cedar-4', 'PlayerOne']);

		const flip = view.getByRole('button', { name: 'Flip board' });
		expect(flip.getAttribute('aria-pressed')).toBe('false');
		await fireEvent.click(flip);

		expect(side(view)).toBe('black');
		expect(names(view)).toEqual(['PlayerOne', 'cedar-4']);
		expect(flip.getAttribute('aria-pressed')).toBe('true');
	});

	it('starts again from the first position when another game is shown', async () => {
		const view = mount();
		await fireEvent.click(view.getByRole('button', { name: /last/i }));
		await fireEvent.click(view.getByRole('button', { name: 'Flip board' }));

		await view.rerender(props({ gameKey: 'game-2' }));

		expect(fen(view)).toBe('start');
		expect(side(view)).toBe('white');
	});

	it('links a name to a profile only when the route passes one', () => {
		const view = mount();
		expect(view.getByRole('link', { name: 'PlayerOne' }).getAttribute('href')).toBe(
			'/players/PlayerOne',
		);
		expect(view.queryByRole('link', { name: 'cedar-4' })).toBeNull();
	});

	it('shows the result card and says so when no move was recorded', () => {
		const view = mount({ historyMap: { '0': position('start') }, maxMoveIndex: 0 });

		expect(view.getByTestId('result')).toBeTruthy();
		expect(view.queryByTestId('board')).toBeNull();
		expect(view.queryByRole('button', { name: 'Flip board' })).toBeNull();
		expect(view.getByText('No moves were recorded for this game.')).toBeTruthy();
	});
});

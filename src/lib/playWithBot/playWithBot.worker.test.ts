import { afterEach, expect, it, vi } from 'vitest';
import type { WorkerRequest } from './playWithBot.worker';

const { registry, withOpeningBookBot, getBestMove } = vi.hoisted(() => {
	const registry = {};
	return {
		registry,
		withOpeningBookBot: vi.fn(() => registry),
		getBestMove: vi.fn(() => ({ moves: [{ from: 'e1', to: 'd1' }] })),
	};
});

vi.mock('@fortemate/dicechess-engine', () => ({
	DiceChess: { getBestMove, withOpeningBookBot },
}));

afterEach(() => vi.unstubAllGlobals());

it('reuses the worker registry for move searches and replies with moves', async () => {
	const worker = {
		onmessage: undefined as ((event: { data: WorkerRequest }) => void) | undefined,
		postMessage: vi.fn(),
	};
	vi.stubGlobal('self', worker);
	await import('./playWithBot.worker');

	const dfen = '4k3/8/8/8/8/8/8/4K3 w - - 0 1 K';
	const options = { algorithm: 'aggressive-book', clock: { remainingMs: 1000, incrementMs: 0 } };
	for (let i = 0; i < 2; i++) {
		worker.onmessage?.({ data: { type: 'getBestMove', payload: { dfen, options } } });
	}

	expect(withOpeningBookBot).toHaveBeenCalledExactlyOnceWith(
		expect.any(String),
		'aggressive',
		'aggressive-book',
		'Aggressive + Book',
	);
	expect(getBestMove).toHaveBeenCalledTimes(2);
	expect(getBestMove).toHaveBeenNthCalledWith(1, dfen, options, registry);
	expect(getBestMove).toHaveBeenNthCalledWith(2, dfen, options, registry);
	expect(worker.postMessage).toHaveBeenCalledWith({
		type: 'getBestMove',
		payload: { moves: [{ from: 'e1', to: 'd1' }] },
	});
});

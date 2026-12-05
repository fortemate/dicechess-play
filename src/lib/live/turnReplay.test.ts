import { describe, it, expect } from 'vitest';
import { dieStateFromValue, expandTurn } from './turnReplay';
import { boardMoveKeys } from '../lastMove';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
// Mid-turn (not the fully-completed turn's fen_after): the mover's side does NOT flip after a single
// micro-move — a dice-chess turn can hold up to three micro-moves for the SAME colour — and the
// engine still tracks the en passant square as usual. This is why the caller (reconstructServerHistory)
// chains the NEXT turn from the server's authoritative `fenAfter` rather than this per-move result.
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e3 0 1';

describe('dieStateFromValue', () => {
	it('maps a dice value to its uppercase piece letter for White', () => {
		expect(dieStateFromValue(1, 'w')).toEqual({ value: 'P', allowed: true, used: false });
	});

	it('maps a dice value to its lowercase piece letter for Black', () => {
		expect(dieStateFromValue(1, 'b')).toEqual({ value: 'p', allowed: true, used: false });
	});
});

describe('expandTurn', () => {
	it('replays a classical castle and spends both dice without Chess960 move metadata', () => {
		const fen = '4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1';
		const dice = [6, 4].map((value) => dieStateFromValue(value, 'w'));
		const { entries } = expandTurn(fen, 'w', dice, ['e1g1']);
		expect(entries[0].fen).toBe('4k3/8/8/8/8/8/8/R4RK1 w - - 1 1');
		expect(entries[0].move).toEqual({ from: 'e1', to: 'g1', promotion: 'NONE' });
		expect(entries[0].dices.map((die) => die.used)).toEqual([true, true]);
		expect(dice.map((die) => die.used)).toEqual([false, false]);
	});

	it.each([
		['6KR', 'H', 'g1h1', '5RK1', ['g1', 'h1', 'f1']], // stationary king
		['4KR2', 'F', 'e1f1', '5RK1', ['e1', 'f1', 'g1']], // stationary rook
		['5KR1', 'G', 'f1g1', '5RK1', ['f1', 'g1']], // swap
		['2RK4', 'C', 'd1c1', '2KR4', ['d1', 'c1']], // queenside swap
		['R3K3', 'A', 'e1a1', '2KR4', ['e1', 'a1', 'c1', 'd1']], // both travel
	])('replays a Chess960 castle from %s with right %s', (rank, right, uci, landed, keys) => {
		const fen = `4k3/8/8/8/8/8/P7/${rank} w ${right} - 0 1`;
		const dice = [6, 4, 1].map((value) => dieStateFromValue(value, 'w'));
		const { entries } = expandTurn(fen, 'w', dice, [uci, 'a2a3'], {
			layout: 'chess960',
			rollPolicy: 'opening-pawn',
		});
		expect(entries).toHaveLength(2);
		expect(entries[0].fen).toBe(`4k3/8/8/8/8/8/P7/${landed} w - - 1 1`);
		expect(boardMoveKeys(entries[0].move)).toEqual(keys);
		expect(entries[0].dices.map((die) => die.used)).toEqual([true, true, false]);
		expect(entries[1].dices.map((die) => die.used)).toEqual([true, true, true]);
	});

	it('produces one PASS entry when the turn has no legal move, without touching the fen', () => {
		const dice = [dieStateFromValue(6, 'w')]; // K, no legal king move from the start position
		const { entries, resultFen } = expandTurn(START, 'w', dice, []);
		expect(entries).toEqual([
			{ fen: START, dices: dice, move: { from: '', to: '', promotion: '' } },
		]);
		expect(resultFen).toBe(START);
	});

	it('walks a single micro-move through the engine, consuming its die', () => {
		const dice = [dieStateFromValue(1, 'w')]; // P
		const { entries, resultFen } = expandTurn(START, 'w', dice, ['e2e4']);
		expect(entries).toHaveLength(1);
		expect(entries[0].fen).toBe(AFTER_E4);
		// Non-promotion moves use the literal 'NONE' (matching the pre-extraction appendTurnEntries
		// convention) — distinct from the PASS entry's empty-string sentinel above.
		expect(entries[0].move).toEqual({ from: 'e2', to: 'e4', promotion: 'NONE' });
		expect(entries[0].dices[0].used).toBe(true);
		expect(resultFen).toBe(AFTER_E4);
	});

	it('leaves an unrelated die unused when only one of several rolled dice is played', () => {
		const dice = [dieStateFromValue(1, 'w'), dieStateFromValue(2, 'w')]; // P, N
		const { entries } = expandTurn(START, 'w', dice, ['e2e4']);
		const [pawnDie, knightDie] = entries[0].dices;
		expect(pawnDie.used).toBe(true);
		expect(knightDie.used).toBe(false);
	});

	it('truncates the walk (instead of throwing) when the engine rejects a move', () => {
		const dice = [dieStateFromValue(1, 'w'), dieStateFromValue(1, 'w')]; // two pawn dice
		// The second e2e4 is illegal — e2 is already empty after the first — so the engine must
		// reject it; the walk should stop with only the first move recorded.
		const { entries, resultFen } = expandTurn(START, 'w', dice, ['e2e4', 'e2e4']);
		expect(entries).toHaveLength(1);
		expect(resultFen).toBe(AFTER_E4);
	});

	it('skips short tokens and keeps only the replayed prefix after malformed coordinates', () => {
		const dice = [1, 1].map((value) => dieStateFromValue(value, 'w'));
		const { entries, resultFen } = expandTurn(START, 'w', dice, ['e2', 'e2e4', 'd2z4', 'd2d4']);
		expect(entries.map((entry) => entry.move)).toEqual([
			{ from: 'e2', to: 'e4', promotion: 'NONE' },
		]);
		expect(entries[0].dices.map((die) => die.used)).toEqual([true, false]);
		expect(resultFen).toBe(AFTER_E4);
	});

	it('stops after the first action when the remaining dice do not allow the second action', () => {
		const dice = [dieStateFromValue(1, 'w'), dieStateFromValue(2, 'w')]; // P, N
		const { entries, resultFen } = expandTurn(START, 'w', dice, ['e2e4', 'd2d4']);
		expect(entries).toHaveLength(1);
		expect(entries[0].move).toEqual({ from: 'e2', to: 'e4', promotion: 'NONE' });
		expect(resultFen).toBe(AFTER_E4);
	});

	it('stops after the first action when an action follows the last die spent', () => {
		const dice = [dieStateFromValue(1, 'w')]; // single P die
		const { entries, resultFen } = expandTurn(START, 'w', dice, ['e2e4', 'd2d4']);
		expect(entries).toHaveLength(1);
		expect(entries[0].move).toEqual({ from: 'e2', to: 'e4', promotion: 'NONE' });
		expect(resultFen).toBe(AFTER_E4);
	});

	it('replays in full when the dice allow every action', () => {
		const dice = [dieStateFromValue(1, 'w'), dieStateFromValue(1, 'w')]; // P, P
		const { entries } = expandTurn(START, 'w', dice, ['e2e4', 'd2d4']);
		expect(entries).toHaveLength(2);
		expect(entries[0].move).toEqual({ from: 'e2', to: 'e4', promotion: 'NONE' });
		expect(entries[1].move).toEqual({ from: 'd2', to: 'd4', promotion: 'NONE' });
		expect(entries[0].dices[0].used).toBe(true);
		expect(entries[0].dices[1].used).toBe(false);
		expect(entries[1].dices[0].used).toBe(true);
		expect(entries[1].dices[1].used).toBe(true);
	});
});

import { getPieceFromFen, buildDfen, getDieValue, DICE_TO_CHAR_MAP } from '../../utils/fenUtils';
import type { DieState } from '../playWithBot/playWithBotDice.svelte';
import { logger } from '../utils/logger';
import { DiceChess, type RulesOptions } from '@fortemate/dicechess-engine/rules';
import type { BoardMove } from '../lastMove';
import type { GameRules } from './liveTypes';

// Engine-driven replay of a single turn's UCI micro-moves — shared by the live store (replaying a
// joining client's backlog, or an incremental TurnPlayed) and archived-game replay
// (reconstructServerHistory, #163). Neither caller trusts a client-derived position: this always
// walks forward from a given starting fen through the engine, exactly like the live board applies
// its own moves, so the two replay paths can never diverge on move semantics.

/** Turns a raw dice value (1-6) back into the piece-letter DieState the UI (and getDieValue)
 * expects, via fenUtils' DICE_TO_CHAR_MAP — the same table buildDfen uses. Unlike a live
 * DiceRolled, a replayed turn's dice have no dfen to read the letters from directly: its dfen has
 * already moved on to the position after the turn.
 */
export function dieStateFromValue(value: number, color: 'w' | 'b'): DieState {
	const letter = DICE_TO_CHAR_MAP[value] ?? String(value);
	return { value: color === 'w' ? letter : letter.toLowerCase(), allowed: true, used: false };
}

/** One micro-move's resulting history entry — everything a historyMap entry needs except the index
 * and active_color (both are the same for every entry in one turn, so the caller supplies them
 * once).
 */
export interface TurnMoveEntry {
	fen: string;
	dices: DieState[];
	move: BoardMove;
}

/** Only the engine's options are accepted by its strict parser. */
export function engineOptions(gameRules?: GameRules): RulesOptions | undefined {
	if (!gameRules) return undefined;
	const { profile, layout, rollPolicy } = gameRules;
	return { profile, layout, rollPolicy };
}

function markDieUsed(diceState: DieState[], targetValue: number): void {
	const idx = diceState.findIndex((d) => d.allowed && !d.used && getDieValue(d) === targetValue);
	if (idx !== -1) {
		diceState[idx].used = true;
	}
}

/** Identify a castle after the engine has accepted the move. Chess960 UCI targets its own rook. */
export function castlingSide(
	boardFen: string,
	from: string,
	to: string,
	layout?: RulesOptions['layout'],
): BoardMove['castle'] {
	const piece = getPieceFromFen(boardFen, from);
	if (piece?.toLowerCase() !== 'k' || from[1] !== to[1]) return undefined;
	if (layout === 'chess960') {
		if (getPieceFromFen(boardFen, to) !== (piece === 'K' ? 'R' : 'r')) return undefined;
	} else if (Math.abs((from.codePointAt(0) ?? 0) - (to.codePointAt(0) ?? 0)) !== 2) {
		return undefined;
	}
	return from[0] < to[0] ? 'kingSide' : 'queenSide';
}

export function consumeRookDie(dice: DieState[]): void {
	markDieUsed(dice, getDieValue('r'));
}

/** Mark the dice spent by a recorded move and identify castling for the board and move list. */
export function consumeMoveDice(
	fen: string,
	dice: DieState[],
	from: string,
	to: string,
	layout?: RulesOptions['layout'],
): BoardMove['castle'] {
	const castle = castlingSide(fen, from, to, layout);
	const piece = getPieceFromFen(fen, from);
	if (piece) markDieUsed(dice, getDieValue(piece));
	if (castle) consumeRookDie(dice);
	return castle;
}

/** Walks a turn's UCI micro-moves through the engine, producing one entry per move — or one PASS
 * entry (the `{from:'',to:'',promotion:''}` convention `buildTurnBlocks` expects) when `moves` is
 * empty. Pure: takes the turn's starting board fen/color/dice, returns the per-move sequence plus
 * the resulting board fen; no history-map indices, no mutation.
 *
 * The walk stops at an action the remaining dice do not allow, at an action after the last die, or
 * when the engine rejects a move (an engine-version mismatch between client and server), truncating
 * the walk instead of throwing — the caller keeps everything successfully replayed up to that point.
 */
export function expandTurn(
	boardFen: string,
	color: 'w' | 'b',
	dice: DieState[],
	moves: string[],
	options?: RulesOptions,
): { entries: TurnMoveEntry[]; resultFen: string } {
	if (moves.length === 0) {
		return {
			entries: [
				{
					fen: boardFen,
					dices: dice.map((d) => ({ ...d })),
					move: { from: '', to: '', promotion: '' },
				},
			],
			resultFen: boardFen,
		};
	}

	const diceValues = dice.map((d) => getDieValue(d));
	let currentDfen = buildDfen(boardFen, diceValues, color);
	const tempDiceState = dice.map((d) => ({ ...d }));
	let nextBoardFen = boardFen;
	const entries: TurnMoveEntry[] = [];
	let previousApplied: string | undefined = undefined;

	for (const move of moves) {
		if (move.length < 4) continue;
		const from = move.slice(0, 2);
		const dest = move.slice(2, 4);
		const promo = move.slice(4) || undefined;

		if (
			dice.length > 0 &&
			previousApplied !== undefined &&
			previousApplied.trim().split(/\s+/).length < 7
		) {
			logger.error('expandTurn: replay rejected a server-confirmed move; turn truncated', {
				move,
				moves,
				color,
			});
			break;
		}

		const applied = DiceChess.applyMove(currentDfen, from, dest, promo, options);
		if (!applied) {
			logger.error('expandTurn: replay rejected a server-confirmed move; turn truncated', {
				move,
				moves,
				color,
			});
			break;
		}

		const castle = consumeMoveDice(nextBoardFen, tempDiceState, from, dest, options?.layout);
		nextBoardFen = applied.split(/\s+/).slice(0, 6).join(' ');
		entries.push({
			fen: nextBoardFen,
			dices: tempDiceState.map((d) => ({ ...d })),
			move: {
				from,
				to: dest,
				promotion: promo?.toUpperCase() ?? 'NONE',
				...(options?.layout === 'chess960' && castle ? { castle } : {}),
			},
		});
		previousApplied = applied;
		currentDfen = applied;
	}

	return { entries, resultFen: nextBoardFen };
}

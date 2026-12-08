import type { BotMoveHistoryState } from '../playWithBot/playWithBotHistory.svelte';
import type { DiceChessTurnHistory } from '../localGamesDB';
import type { GameRulesInputWire } from '../ingest/types';
import { splitDfen, stripDfen } from '../live/dfenUtils';
import { consumeMoveDice } from '../live/turnReplay';

export interface ReconstructedHistory {
	historyMap: Record<string, BotMoveHistoryState>;
	maxMoveIndex: number;
}

function parseUci(uci: string): { from: string; to: string; promotion: string } {
	// Guard against malformed/non-move strings (e.g. a pass): empty squares are
	// rendered as a PASS downstream rather than producing bogus coordinates.
	if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(uci)) {
		return { from: '', to: '', promotion: '' };
	}
	return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.slice(4) };
}

/**
 * Rebuilds the index→state history map from a finished game's per-turn record so
 * it can be replayed move-by-move. Every board FEN is already materialized on the
 * record (`start_dfen`, per-move `fen_after`, `end_dfen`), so no engine replay is
 * needed.
 *
 * Mirrors how {@link DiceChessTurnHistory} is recorded during live play: index 0
 * is the initial position carrying the first turn's dice, then one state per
 * micro-move, with a dice-roll state introducing every later turn.
 */
export function reconstructHistoryMap(
	turns: DiceChessTurnHistory[],
	gameRules?: GameRulesInputWire,
): ReconstructedHistory {
	const historyMap: Record<string, BotMoveHistoryState> = {};
	let index = 0;
	const chess960 = gameRules?.layout === 'chess960';

	const initialFen = stripDfen(gameRules?.initial_dfen ?? turns[0]?.start_dfen ?? '');
	historyMap['0'] = {
		fen: initialFen,
		active_color: 'w',
		dices: [],
		gameMoveHistoryMove: null,
	};

	turns.forEach((turn, turnIndex) => {
		const color: 'w' | 'b' = turn.active_color === 'WHITE' ? 'w' : 'b';
		const { fen6, dice } = splitDfen(turn.start_dfen);
		const dices = dice.map((value) => ({ value, allowed: true, used: false }));

		if (turnIndex === 0) {
			// The first roll lands on the initial state (index 0), as in live play.
			historyMap['0'].dices = dices;
			historyMap['0'].active_color = color;
		} else {
			index += 1;
			historyMap[String(index)] = {
				fen: fen6,
				active_color: color,
				dices,
				gameMoveHistoryMove: null,
			};
		}

		let fen = fen6;
		let remainingDice = dices;
		for (const move of turn.moves) {
			const played = parseUci(move.uci);
			remainingDice = chess960 ? remainingDice.map((d) => ({ ...d })) : [];
			const castle =
				chess960 && played.from
					? consumeMoveDice(fen, remainingDice, played.from, played.to, 'chess960')
					: undefined;
			fen = stripDfen(move.fen_after ?? turn.end_dfen);
			index += 1;
			historyMap[String(index)] = {
				fen,
				active_color: color,
				dices: remainingDice,
				gameMoveHistoryMove: { ...played, ...(castle ? { castle } : {}) },
			};
		}
	});

	return { historyMap, maxMoveIndex: index };
}

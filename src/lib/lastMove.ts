import type { Key } from '@lichess-org/chessground/types';

export interface BoardMove {
	from: string;
	to: string;
	promotion: string;
	/** On Chess960 castles, `to` is the rook's origin on the wire. */
	castle?: 'kingSide' | 'queenSide';
}

/** Squares highlighted by chessground. Castles can move either or both pieces. */
export function boardMoveKeys(move?: BoardMove | null): Key[] | undefined {
	if (!move?.from || !move.to) return undefined;
	if (move.castle) {
		const rank = move.from[1];
		const landings = move.castle === 'kingSide' ? ['g', 'f'] : ['c', 'd'];
		return [...new Set([move.from, move.to, ...landings.map((file) => file + rank)])] as Key[];
	}
	return [move.from as Key, move.to as Key];
}

export function lastMoveKeys(entry?: { gameMoveHistoryMove: BoardMove | null }): Key[] | undefined {
	return boardMoveKeys(entry?.gameMoveHistoryMove);
}

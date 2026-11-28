// What the replay of a finished game says beyond its moves (#303). Pure and rune-free.
//
// One replay template serves two routes: `/replay/[id]` for a game on the server and
// `/games/[id]` for a game saved on the device. The two know different things about a game. The
// server's history is neutral, with no "me" in it, so its headline names the winner; a game on
// the device was always played by its visitor against a bot, so its headline speaks to them.
// Everything here turns those facts into words; none of it computes a rating or a result.
import { m } from '../paraglide/messages';
import type { LocalGameRecord } from '../localGamesDB';
import type { PublicPlayer } from '../live/liveTypes';
import type { TurnBlock } from '../types';

/** One seat as the replay shows it, on the strip beside the board. */
export interface ReplaySide {
	name: string;
	bot: boolean;
	/** Rating at the start of the game, when the server recorded one. */
	rating?: number;
}

/** A seat of a server game. A seat without a name is called by its colour. */
export function serverSide(player: PublicPlayer | null | undefined, colour: string): ReplaySide {
	return { name: player?.name || colour, bot: player?.kind === 'Bot', rating: player?.rating };
}

/** "cedar-4 won", "White won" for a nameless seat, or "Draw". `result` is from White's side. */
export function serverHeadline(result: number, white: ReplaySide, black: ReplaySide): string {
	if (result === 0) return m.games_replay_draw();
	return m.games_replay_won({ name: result > 0 ? white.name : black.name });
}

/** "You won", "You lost" or "Draw", for a game the visitor played on this device. */
export function deviceHeadline(record: Pick<LocalGameRecord, 'result' | 'player_color'>): string {
	if (record.result === 0) return m.games_replay_draw();
	const won = record.result > 0 === (record.player_color === 'WHITE');
	return won ? m.games_replay_you_won() : m.games_replay_you_lost();
}

/** "5 + 3", or "No clock". A device game stores its limit in minutes and its increment in
 * seconds, as the practice game keeps them (`playWithBotStore`). */
export function deviceClock(record: Pick<LocalGameRecord, 'time_limit' | 'time_bonus'>): string {
	if (!record.time_limit) return m.games_replay_no_clock();
	return m.games_replay_clock({ minutes: record.time_limit, increment: record.time_bonus ?? 0 });
}

/** The seats that are bots, White first: the ones a visitor can be offered to challenge. */
export function botSeats(white: ReplaySide, black: ReplaySide): ReplaySide[] {
	return [white, black].filter((side) => side.bot);
}

/** How many turns the game had: one row of the move list each. */
export function turnCount(blocks: readonly TurnBlock[]): number {
	return blocks.length;
}

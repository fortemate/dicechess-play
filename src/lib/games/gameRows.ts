// One row of My games (#302). Pure and rune-free.
//
// The list mixes two records that carry different data: a game saved on the device
// (`LocalGameRecord`, always against a bot that runs in the browser) and a game the server
// recorded (`PlayerGame`, a summary). The page used to draw each with its own card. A row is
// what both can say about a game in the same columns: how it went, against whom, as which
// colour and how it ended, what kind of game it was, on what clock and when.
//
// A row words only what its record states. A server game is "Rated" or "Not rated" from the
// flag the server sent: the summary does not say whether an unrated game was a casual or a
// training one, so the row does not guess.
import { botLabel } from '../bots';
import { endReasonLabel, playerOutcome, terminationLabel, type GameResult } from '../gameOutcome';
import { SEAT_LABELS } from '../live/playerLabel';
import { parseGameResultsTimeControl } from '../live/timeControls';
import { m } from '../paraglide/messages';
import { deviceClock } from '../replay/replayView';
import type { SyncStatus } from '../localGamesDB';
import type { GameHistoryItem } from '../stores/gameHistoryMerge';
import type { PlayerOpponent } from './gamesApi';

export interface GameRow {
	/** Unique in the list: the id of the game. */
	key: string;
	/** Where the replay lives: a device game and a server game have different routes. */
	replay: { route: '/games/[id]' | '/replay/[id]'; id: string };
	result: GameResult;
	opponent: string;
	bot: boolean;
	/** The opponent's rating at the start of the game, when the server recorded one. */
	rating?: number;
	/** "White · King captured": the colour the visitor played and how the game ended. */
	summary: string;
	/** Rated, Not rated or Practice. */
	kind: string;
	/** A remark about the record itself: a device game that is not saved to the server yet. */
	note: string | null;
	speed: string;
	/** ISO-8601; the page formats it. */
	playedAt: string;
}

/** What a row says about a device record that is not on the server: still on its way, or
 * refused for good. A record that is saved needs no remark. */
const SYNC_NOTE: Partial<Record<SyncStatus, () => string>> = {
	pending: () => m.games_row_note_saving(),
	quarantined: () => m.games_row_note_local_only(),
};

const summaryOf = (colour: string, ending: string): string =>
	ending ? m.games_row_summary({ colour, ending }) : colour;

/** What the list says about one game, whichever record it came from. */
export function gameRow(item: GameHistoryItem): GameRow {
	if (item.source === 'local') {
		const game = item.game;
		return {
			key: game.id,
			replay: { route: '/games/[id]', id: game.id },
			result: playerOutcome(game.result, game.player_color),
			opponent: botLabel(game.bot_id),
			bot: true,
			summary: summaryOf(
				game.player_color === 'WHITE' ? m.common_seat_white() : m.common_seat_black(),
				endReasonLabel(game.end_reason),
			),
			kind: m.games_row_kind_practice(),
			note: SYNC_NOTE[game.sync_status]?.() ?? null,
			speed: deviceClock(game),
			playedAt: game.start_time,
		};
	}
	const game = item.game;
	return {
		key: game.gameId,
		replay: { route: '/replay/[id]', id: game.gameId },
		result: game.result,
		opponent: game.opponent.name ?? m.games_row_anonymous(),
		bot: game.opponent.kind === 'Bot',
		rating: game.opponent.rating,
		summary: summaryOf(SEAT_LABELS[game.seat], terminationLabel(game.termination)),
		kind: game.rated ? m.games_row_kind_rated() : m.games_row_kind_unrated(),
		note: null,
		speed: parseGameResultsTimeControl(game.timeControl),
		playedAt: game.finishedAt,
	};
}

export interface SourceCounts {
	all: number;
	online: number;
	device: number;
}

/** How many games each source holds, with no filter applied: every game on the device, and the
 * visitor's whole online total from the opponents summary (#174), which is exact even though
 * the list of online games is loaded a page at a time. */
export function sourceCounts(
	deviceGames: number,
	opponents: readonly PlayerOpponent[],
): SourceCounts {
	const online = opponents.reduce((sum, opponent) => sum + opponent.games, 0);
	return { all: deviceGames + online, online, device: deviceGames };
}

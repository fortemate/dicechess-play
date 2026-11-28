/**
 * The finished games of Arena (#305): the client's mirror of play-api's `GET /games/finished`
 * and the filters a visitor sets on it.
 *
 * The listing is the server's from end to end. It keeps a window of recent days (it says how
 * many in `windowDays`), orders the games newest first, and applies every filter and the paging
 * itself. Nothing here filters or orders a page it received: unlike the live list, which works
 * on one capped page, a filter applied to part of this listing would lie about its total.
 *
 * The wire mirrors play-api verbatim (`docs/src/content/docs/reference/rest.md`, "List recently
 * finished games", and `data-shapes.md`, "Finished game"):
 *   - `players` and `timeControl` have the shape of a live game of `GET /games`;
 *   - a seat's `rating` is the rating it carried INTO the game, and `null` when the server does
 *     not show one (a casual or a training game, a provisional rating, an anonymous seat). It is
 *     never today's rating;
 *   - `turns` counts each side's turn as one, and is `null` for an old game without the number;
 *   - `timeControl` is `null` only for a stored control the server cannot read back.
 * A walk over several pages may repeat a game, because new games enter at the front between two
 * requests, so `gameId` is the key (`mergePage`).
 *
 * Pure and rune-free apart from the one `fetch`; the feed (`finishedGamesFeed`) owns the state.
 */
import { apiBase } from '#lib/live/liveApi.js';
import type { PlayerKind, TimeControl } from '#lib/live/liveTypes.js';
import type { GameKind, SpeedFilter } from './liveGames';

/** A seat of a finished game. `rating` is explicitly `null` on this wire, never absent. */
export interface FinishedSeat {
	kind: PlayerKind;
	name: string | null;
	rating: number | null;
}

export type FinishedResult = 'white' | 'black' | 'draw';

export interface FinishedGame {
	gameId: string;
	players: { white: FinishedSeat; black: FinishedSeat };
	result: FinishedResult;
	/** Raw wire value, e.g. `king_captured`; put into words by `terminationLabel`. */
	termination: string;
	timeControl: TimeControl | null;
	turns: number | null;
	/** ISO-8601, UTC. */
	finishedAt: string;
}

export interface FinishedGames {
	games: FinishedGame[];
	/** How many games of the window the filters keep, whatever the page. */
	total: number;
	/** How many days back the listing reaches. The server's choice. */
	windowDays: number;
}

/** Which result a visitor asks for, or any. */
export type ResultFilter = 'any' | FinishedResult;
export const RESULT_FILTERS: readonly ResultFilter[] = ['any', 'white', 'black', 'draw'];

export interface FinishedFilters {
	kind: GameKind;
	speed: SpeedFilter;
	result: ResultFilter;
	/** What the visitor typed into the search field. */
	query: string;
}

export const NO_FINISHED_FILTERS: FinishedFilters = {
	kind: 'all',
	speed: 'any',
	result: 'any',
	query: '',
};

/** How many games one request asks for: the first page and every "show more". */
export const FINISHED_PAGE = 25;

/** Whether any filter is narrowing the listing. */
export function isFinishedFiltered(filters: FinishedFilters): boolean {
	return (
		filters.kind !== 'all' ||
		filters.speed !== 'any' ||
		filters.result !== 'any' ||
		filters.query.trim() !== ''
	);
}

/** The query of one request. A filter left at its default is left out, so the default request
 * is the bare listing; the search is sent trimmed, as the server matches it. */
export function finishedQuery(filters: FinishedFilters, offset = 0, limit = FINISHED_PAGE): string {
	const params = new URLSearchParams();
	if (filters.kind !== 'all') params.set('players', filters.kind);
	if (filters.speed !== 'any') params.set('category', filters.speed);
	if (filters.result !== 'any') params.set('result', filters.result);
	const text = filters.query.trim();
	if (text) params.set('q', text);
	params.set('limit', String(limit));
	if (offset > 0) params.set('offset', String(offset));
	return params.toString();
}

/** One page of the listing. Throws on a bad status, like the other listing clients. */
export async function listFinishedGames(
	filters: FinishedFilters,
	offset = 0,
	signal?: AbortSignal,
): Promise<FinishedGames> {
	const res = await fetch(`${apiBase()}/games/finished?${finishedQuery(filters, offset)}`, {
		signal,
	});
	if (!res.ok) throw new Error(`listFinishedGames failed: ${res.status}`);
	return (await res.json()) as FinishedGames;
}

/** The games on screen with another page added, each game once: the listing moves between two
 * requests, so a later page can bring a game the earlier one already had. */
export function mergePage(
	shown: readonly FinishedGame[],
	page: readonly FinishedGame[],
): FinishedGame[] {
	const seen = new Set(shown.map((game) => game.gameId));
	return [...shown, ...page.filter((game) => !seen.has(game.gameId))];
}

/** Turns as the move list of a replay numbers them: White's turn and Black's reply are one.
 * The server counts each side's turn; `null` stays `null`. */
export function roundsOf(turns: number | null): number | null {
	return turns === null ? null : Math.ceil(turns / 2);
}

/**
 * Creating a game with a friend, by link (#256, #258, #276).
 *
 * The friend tab of Play makes one request, sends the creator to their own board, and hands the
 * friend's link over through session storage (`friendInvite.ts`). The board's address carries
 * only the creator's seat token.
 *
 * Both seats of the game are registered to the creator, so the "colour choice" is only which of
 * the two seat tokens the creator keeps. A random colour is resolved here, when the game is
 * created, not when the friend joins. For the same reason a game by link is always casual.
 */
import { getGuestUuid } from '#lib/ingest/guestIdentity.js';
import { rememberFriendInvite } from './friendInvite';
import { createGame } from './liveApi';
import type { GameRulesPresetId, Seat, TimeControl } from './liveTypes';
import { buildJoinUrl, resolveSeats } from './seatLink';

export type FriendColor = Seat | 'random';

/** The setup panel speaks of three colours; `resolveSeats` takes a seat or 'random'. */
export const FRIEND_COLOR_VALUES = { random: 'random', white: 'White', black: 'Black' } as const;

/**
 * Create the game and return the address of the creator's own board. Throws when the server
 * cannot be reached, returns an incomplete answer, or fails to confirm the requested rules.
 */
export async function createFriendGame(
	timeControl: TimeControl | null,
	color: FriendColor,
	origin: string,
	variantId?: GameRulesPresetId,
): Promise<string> {
	const guest = getGuestUuid();
	// Ask the server to hold the game until the friend has joined (#276, play-api#334). A server
	// without that phase ignores the request and starts the game at once; the board reads which of
	// the two happened from the game's own state, so nothing here depends on the answer.
	const res = await createGame(guest, guest, timeControl, true, variantId);
	const white = res.tokens.find((t) => t.seat === 'White');
	const black = res.tokens.find((t) => t.seat === 'Black');
	if (!white || !black) throw new Error('Server did not return both seat tokens');
	const { mine, theirs } = resolveSeats(color, white, black);
	rememberFriendInvite(res.gameId, buildJoinUrl(origin, res.gameId, theirs.token, theirs.seat));
	return buildJoinUrl(origin, res.gameId, mine.token, mine.seat);
}

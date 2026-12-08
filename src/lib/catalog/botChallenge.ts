import { PlayBotError, playBot, type PlayBotMatch, type PlayBotRequest } from './catalogApi';
import { buildJoinUrl } from '#lib/live/seatLink.js';
import { m } from '#lib/paraglide/messages.js';

// Shared by the Play catalog and the rematch button on a finished board (#215).

export const GENERIC_START_FAILURE = 'Could not start the game right now — try again in a minute.';

/** Format the server's plain-text conflict message for the visitor. */
export function presentableConflictMessage(body: string): string {
	const trimmed = body.trim();
	if (!trimmed) return GENERIC_START_FAILURE;
	const capitalized = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
	return /[.!?]$/.test(capitalized) ? capitalized : `${capitalized}.`;
}

/** Translate the structured ruleset conflict and show the server's other conflict messages. */
export function describeStartFailure(error: unknown): string {
	if (error instanceof PlayBotError && error.rulesetUnavailable) {
		return m.play_bot_rules_changed();
	}
	return error instanceof PlayBotError && error.status === 409
		? presentableConflictMessage(error.body)
		: GENERIC_START_FAILURE;
}

/** Starts the game and resolves both the seat URL to move to and the match itself — callers need
 * the game id as well, to record the setup for a later rematch (`lastBotGame.ts`).
 *
 * Callers navigate with a full page load (`window.location.href`): the board page connects fresh
 * from the seat token in the URL — the same pattern the lobby's seek-accept flow uses.
 */
export async function startBotGame(
	request: PlayBotRequest,
	origin: string,
): Promise<{ match: PlayBotMatch; url: string }> {
	const match = await playBot(request);
	return { match, url: buildJoinUrl(origin, match.gameId, match.token, match.seat) };
}

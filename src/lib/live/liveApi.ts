import type {
	CreateGameResponse,
	GameMoves,
	GameRulesPresetId,
	PublicGameState,
	TimeControl,
} from './liveTypes';

// REST + WebSocket-URL helpers against play-api. The base URL is configured via VITE_PLAY_API_URL;
// when empty, live play is disabled (and so is finished-game recording — see ingest/ingestClient.ts,
// which shares this base). Read at call time so it is easy to stub in tests.

export function apiBase(): string {
	return (import.meta.env.VITE_PLAY_API_URL as string | undefined) ?? '';
}

/** Whether a play-api base URL is configured (live play available). */
export function isLiveEnabled(): boolean {
	return apiBase() !== '';
}

/**
 * Create a game; returns the game id, the dice commitment, and a join token per seat. A `timeControl`
 * is sent only when given, leaving the server to apply its default otherwise. `awaitJoins` asks for a
 * game by link that waits for both seats before its first roll (play-api#334); the response's
 * `startup` says whether the server granted it. An explicit `variantId` has to be acknowledged,
 * since an older server can ignore the field and still return tokens for a classic game.
 */
export async function createGame(
	white: string,
	black: string,
	timeControl?: TimeControl | null,
	awaitJoins = false,
	variantId?: GameRulesPresetId,
): Promise<CreateGameResponse> {
	const body: {
		white: string;
		black: string;
		timeControl?: TimeControl;
		awaitJoins?: boolean;
		variantId?: GameRulesPresetId;
	} = {
		white,
		black,
	};
	if (timeControl) body.timeControl = timeControl;
	if (awaitJoins) body.awaitJoins = true;
	if (variantId) body.variantId = variantId;
	const res = await fetch(`${apiBase()}/games`, {
		method: 'POST',
		// `credentials: 'include'` because #235 made this path session-aware: the session WINS and the body's
		// guest id is only the anonymous fallback. Without the cookie the server sees no session, seats the
		// account as a guest, and the game is recorded under `guest:<uuid>` — so the account's history stays
		// empty and its rating never moves, which is exactly what production showed before this.
		credentials: 'include',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});
	if (!res.ok) throw new Error(`createGame failed: ${res.status}`);
	const game = (await res.json()) as CreateGameResponse;
	if (variantId && game.gameRules?.presetId !== variantId) {
		throw new Error('Server did not confirm the requested game variant');
	}
	return game;
}

/** Fetch the current public state of a game (e.g. before connecting, or for a spectator). */
export async function getState(id: string): Promise<PublicGameState> {
	const res = await fetch(`${apiBase()}/games/${id}`);
	if (!res.ok) throw new Error(`getState failed: ${res.status}`);
	return (await res.json()) as PublicGameState;
}

/**
 * Whether the server still knows a live game with this id: `true` (200), `false` (404) or `null` when
 * the answer says neither (a transport failure, a 5xx). A cancelled or expired game by link is evicted
 * and never archived, so a 404 here together with a 404 from the archive means the game is gone.
 */
export async function liveGameExists(id: string): Promise<boolean | null> {
	try {
		// Bounded like `getMoves`: the store waits on this before it may probe again, so a request
		// that hangs must not hold every later probe back.
		const res = await fetch(`${apiBase()}/games/${id}`, { signal: AbortSignal.timeout(5000) });
		if (res.ok) return true;
		return res.status === 404 ? false : null;
	} catch {
		return null;
	}
}

/** Fetch the current roll's authoritative tree, bounding each fallback attempt to five seconds. */
export async function getMoves(id: string): Promise<GameMoves> {
	const res = await fetch(`${apiBase()}/games/${id}/moves`, { signal: AbortSignal.timeout(5000) });
	if (!res.ok) throw new Error(`getMoves failed: ${res.status}`);
	return (await res.json()) as GameMoves;
}

/** Resolved dicechess-rules version from play-api's /health (not its application /version). */
export async function getRulesVersion(): Promise<string | null> {
	const res = await fetch(`${apiBase()}/health`, { signal: AbortSignal.timeout(5000) });
	if (!res.ok) throw new Error(`getRulesVersion failed: ${res.status}`);
	const health = (await res.json()) as { rulesVersion?: unknown };
	return typeof health.rulesVersion === 'string' ? health.rulesVersion : null;
}

/** The WebSocket URL for a game; pass the seat token to play, `spectator` to watch read-only.
 *
 * `guest` is our anonymous identity, and it is what makes a friend-by-link game have two players
 * (play-api #285). Both seats of such a game start held by the SAME id — the creator's, because a
 * friend is authorized by possessing a seat token rather than by being named — so until the joiner
 * says who they are, the game is recorded as the creator playing themselves and neither player finds
 * it in their history afterwards. Redeeming the token is the only moment to say it, and a handshake
 * has no body to put it in, hence a query param.
 *
 * Only sent alongside a token: a spectator claims nothing, and the server only looks at it on the
 * seated path. A signed-in visitor's session wins over it server-side, so it is harmless to send.
 */
export function wsUrl(
	id: string,
	token: string | null,
	guest: string | null = null,
	spectator = false,
): string {
	const base = apiBase().replace(/^http/, 'ws');
	// Built by hand rather than with URLSearchParams on purpose: that encodes a space as `+`, and this
	// is a live path whose escaping should not change as a side effect of adding a parameter.
	const parts: string[] = [];
	// `mode=spectator` is the explicit read-only subscription (play-api ADR 007 / rematch-v1). It
	// takes precedence over BOTH an account cookie and a seat token server-side, so nothing else is
	// sent with it: a follower of a rematch chain must never restore or claim a seat, not even in
	// the browser of someone who is playing the game they are watching.
	if (spectator) parts.push('mode=spectator');
	else {
		if (token) parts.push(`token=${encodeURIComponent(token)}`);
		if (token && guest) parts.push(`guest=${encodeURIComponent(guest)}`);
	}
	const query = parts.length > 0 ? `?${parts.join('&')}` : '';
	return `${base}/games/${id}/ws${query}`;
}

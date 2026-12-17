/**
 * Storage snapshot collection, conflict classification, and non-clobbering idempotent merge (#298).
 */
import {
	getAllLocalGames,
	getDB,
	stampPendingGuestId,
	type LocalGameRecord,
} from '#lib/localGamesDB.js';
import { peekGuestId, setGuestId } from '#lib/ingest/guestIdentity.js';
import { flushOutbox } from '#lib/ingest/outbox.js';
import { isLiveEnabled } from '#lib/live/liveApi.js';
import { FOLLOW_INTENT_KEY, MAX_PINNED } from '#lib/live/followIntent.js';
import { FRIEND_INVITE_STORAGE_KEY } from '#lib/live/friendInvite.js';
import { botStatsStore } from '#lib/botStatsStore.svelte.js';
import { preferencesStore } from '#lib/preferencesStore.svelte.js';
import { localGamesStore } from '#lib/stores/localGamesStore.svelte.js';
import { themeStore } from '#lib/stores/themeStore.svelte.js';
import { isAllowedHandoffSource } from './config.js';
import {
	HANDOFF_MAX_ONBOARDED,
	HANDOFF_MAX_VALUE_CHARS,
	HANDOFF_ONBOARDED_PREFIX,
	HANDOFF_PREF_KEYS,
	retargetInviteUrl,
	type FriendInviteRecord,
	type GuestHandoffPayload,
	type GuestHandoffSnapshot,
} from './payload.js';

export interface TargetStateSummary {
	guestId: string | null;
	hasPrefs: boolean;
	localGameCount: number;
	localGameIds: ReadonlySet<string>;
}

export type HandoffConflictReason = 'different-identity' | 'existing-data' | 'unverified-referrer';

export type HandoffClassification =
	| { kind: 'noop' }
	| { kind: 'reject' }
	| { kind: 'auto-apply'; preserveExistingPrefs: boolean }
	| { kind: 'confirm'; reason: HandoffConflictReason };

export type ConflictDecision = 'use-incoming' | 'keep-target-merge-games' | 'dismiss';

export type ApplyHandoffResult =
	| {
			ok: true;
			appliedIdentity: boolean;
			importedGames: number;
			importedPendingGames: number;
			totalLocalGames: number;
			omittedLocalGames: number;
			omittedPendingGames: number;
	  }
	| {
			ok: false;
			reason: 'identity-write-failed' | 'games-write-failed';
	  };

function readLocalStorageMap(): Record<string, string> {
	if (typeof localStorage === 'undefined') return {};
	const map: Record<string, string> = {};
	try {
		for (const key of HANDOFF_PREF_KEYS) {
			const val = localStorage.getItem(key);
			if (val !== null && val.length <= HANDOFF_MAX_VALUE_CHARS) {
				map[key] = val;
			}
		}
		let onboardedCount = 0;
		for (let i = 0; i < localStorage.length; i++) {
			if (onboardedCount >= HANDOFF_MAX_ONBOARDED) break;
			const key = localStorage.key(i);
			if (!key?.startsWith(HANDOFF_ONBOARDED_PREFIX)) continue;
			const val = localStorage.getItem(key);
			if (val !== null && val.length <= HANDOFF_MAX_VALUE_CHARS) {
				map[key] = val;
				onboardedCount++;
			}
		}
	} catch {
		// Blocked storage: carry what we can read cleanly.
	}
	return map;
}

function readFollowIntentPins(): string[] {
	if (typeof sessionStorage === 'undefined') return [];
	try {
		const raw = sessionStorage.getItem(FOLLOW_INTENT_KEY);
		if (!raw) return [];
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed
			.filter((id): id is string => typeof id === 'string' && id.length > 0)
			.slice(0, MAX_PINNED);
	} catch {
		return [];
	}
}

function readFriendInvite(sourceOrigin: string, targetOrigin: string): FriendInviteRecord | null {
	if (typeof sessionStorage === 'undefined') return null;
	try {
		const raw = sessionStorage.getItem(FRIEND_INVITE_STORAGE_KEY);
		if (!raw) return null;
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== 'object' || parsed === null) return null;
		const { gameId, url } = parsed as Record<string, unknown>;
		if (typeof gameId !== 'string' || typeof url !== 'string') return null;
		const retargeted = retargetInviteUrl(url, sourceOrigin, targetOrigin);
		return retargeted ? { gameId, url: retargeted } : null;
	} catch {
		return null;
	}
}

async function readLocalGamesForSnapshot(): Promise<LocalGameRecord[]> {
	if (typeof indexedDB === 'undefined') return [];
	try {
		return await getAllLocalGames();
	} catch {
		return getAllLocalGames();
	}
}

async function readLocalGamesForInspect(): Promise<LocalGameRecord[]> {
	if (typeof indexedDB === 'undefined') return [];
	try {
		return await getAllLocalGames();
	} catch {
		return [];
	}
}

/** Collects persisted guest identity, settings, IndexedDB games, and tab session state without minting a guest id. */
export async function collectGuestSnapshot(
	sourceOrigin: string,
	targetOrigin: string,
	now: number = Date.now(),
): Promise<GuestHandoffSnapshot> {
	const localGames = await readLocalGamesForSnapshot();
	return {
		sourceOrigin: new URL(sourceOrigin).origin,
		issuedAt: now,
		guestId: peekGuestId(),
		localStorage: readLocalStorageMap(),
		localGames,
		followIntent: readFollowIntentPins(),
		friendInvite: readFriendInvite(sourceOrigin, targetOrigin),
	};
}

/** Inspects whether the target origin already holds a guest identity, preferences, or local games. */
export async function inspectTargetState(
	snapshotGuestId?: string | null,
): Promise<TargetStateSummary> {
	const guestId = snapshotGuestId !== undefined ? snapshotGuestId : peekGuestId();
	const prefs = readLocalStorageMap();
	const games = await readLocalGamesForInspect();
	return {
		guestId,
		hasPrefs: Object.keys(prefs).length > 0,
		localGameCount: games.length,
		localGameIds: new Set(games.map((game) => game.id)),
	};
}

export function hasIncomingData(payload: GuestHandoffPayload): boolean {
	return (
		payload.guestId !== null ||
		Object.keys(payload.localStorage).length > 0 ||
		payload.localGames.length > 0 ||
		payload.followIntent.length > 0 ||
		payload.friendInvite !== null ||
		payload.totalLocalGames > 0
	);
}

/**
 * Decides whether a decoded hand-off payload can be applied automatically, needs user
 * confirmation because target storage already exists or referrer is unverified, or must be rejected.
 */
export function classifyHandoff(params: {
	payload: GuestHandoffPayload;
	referrer: string;
	allowedSourceOrigins: readonly string[];
	targetState: TargetStateSummary;
}): HandoffClassification {
	const { payload, referrer, allowedSourceOrigins, targetState } = params;
	const referrerVerified = isAllowedHandoffSource(referrer, allowedSourceOrigins);

	if (referrer && !referrerVerified) {
		return { kind: 'reject' };
	}
	if (!hasIncomingData(payload)) {
		return { kind: 'noop' };
	}

	const targetEmpty =
		targetState.guestId === null && !targetState.hasPrefs && targetState.localGameIds.size === 0;
	const sameIdentity =
		targetState.guestId !== null &&
		payload.guestId !== null &&
		payload.guestId === targetState.guestId;

	if (referrerVerified && (targetEmpty || sameIdentity)) {
		return { kind: 'auto-apply', preserveExistingPrefs: sameIdentity };
	}

	if (!referrerVerified) {
		return { kind: 'confirm', reason: 'unverified-referrer' };
	}
	if (
		targetState.guestId !== null &&
		payload.guestId !== null &&
		payload.guestId !== targetState.guestId
	) {
		return { kind: 'confirm', reason: 'different-identity' };
	}
	return { kind: 'confirm', reason: 'existing-data' };
}

function mergeLocalStoragePrefs(
	incoming: Record<string, string>,
	preserveExistingPrefs: boolean,
): void {
	if (typeof localStorage === 'undefined') return;
	try {
		for (const [key, value] of Object.entries(incoming)) {
			if (preserveExistingPrefs && localStorage.getItem(key) !== null) continue;
			localStorage.setItem(key, value);
		}
	} catch {
		// Blocked storage: leave partial updates ignored cleanly.
	}
}

function mergeFollowIntentPins(incomingPins: readonly string[]): void {
	if (incomingPins.length === 0 || typeof sessionStorage === 'undefined') return;
	const existing = readFollowIntentPins();
	const merged: string[] = [...existing];
	for (const id of incomingPins) {
		if (!merged.includes(id)) merged.push(id);
	}
	try {
		sessionStorage.setItem(FOLLOW_INTENT_KEY, JSON.stringify(merged.slice(0, MAX_PINNED)));
	} catch {
		// Ignore blocked sessionStorage.
	}
}

function mergeFriendInvite(
	incomingInvite: FriendInviteRecord | null,
	sourceOrigin: string,
	targetOrigin: string,
): void {
	if (!incomingInvite || typeof sessionStorage === 'undefined') return;
	const retargeted = retargetInviteUrl(incomingInvite.url, sourceOrigin, targetOrigin);
	if (!retargeted) return;
	try {
		if (sessionStorage.getItem(FRIEND_INVITE_STORAGE_KEY) !== null) return;
		sessionStorage.setItem(
			FRIEND_INVITE_STORAGE_KEY,
			JSON.stringify({ gameId: incomingInvite.gameId, url: retargeted }),
		);
	} catch {
		// Ignore blocked sessionStorage.
	}
}

async function mergeLocalGames(
	games: readonly LocalGameRecord[],
	incomingGuestId: string | null,
): Promise<{ ok: boolean; importedGames: number; importedPendingGames: number }> {
	if (games.length === 0 || typeof indexedDB === 'undefined') {
		return { ok: true, importedGames: 0, importedPendingGames: 0 };
	}
	try {
		const db = await getDB();
		const tx = db.transaction('local_games', 'readwrite');
		let importedGames = 0;
		let importedPendingGames = 0;
		for (const game of games) {
			const existing = await tx.store.get(game.id);
			if (existing) continue;
			const plainRecord = structuredClone(game);
			if (plainRecord.sync_status === 'pending' && incomingGuestId && !plainRecord.guest_id) {
				plainRecord.guest_id = incomingGuestId;
			}
			await tx.store.put(plainRecord);
			importedGames++;
			if (plainRecord.sync_status === 'pending') importedPendingGames++;
		}
		await tx.done;
		return { ok: true, importedGames, importedPendingGames };
	} catch {
		return { ok: false, importedGames: 0, importedPendingGames: 0 };
	}
}

async function applyIncomingIdentityAndPrefs(
	payload: GuestHandoffPayload,
	options: {
		preserveExistingPrefs?: boolean;
		previousTargetGuestId?: string | null;
	},
): Promise<
	{ ok: true; appliedIdentity: boolean } | { ok: false; reason: 'identity-write-failed' }
> {
	if (
		options.previousTargetGuestId &&
		payload.guestId &&
		options.previousTargetGuestId !== payload.guestId &&
		typeof indexedDB !== 'undefined'
	) {
		try {
			await stampPendingGuestId(options.previousTargetGuestId);
		} catch {
			// Ignore storage errors so identity switch can still proceed safely.
		}
	}
	let appliedIdentity = false;
	if (payload.guestId) {
		if (!setGuestId(payload.guestId)) {
			return { ok: false, reason: 'identity-write-failed' };
		}
		appliedIdentity = true;
	}
	mergeLocalStoragePrefs(payload.localStorage, options.preserveExistingPrefs ?? false);
	themeStore.reload();
	preferencesStore.reload();
	botStatsStore.reload();
	return { ok: true, appliedIdentity };
}

/** Applies a validated guest hand-off decision without silently overwriting existing target records. */
export async function applyGuestHandoff(
	payload: GuestHandoffPayload,
	decision: ConflictDecision,
	options: {
		preserveExistingPrefs?: boolean;
		previousTargetGuestId?: string | null;
		targetOrigin: string;
	},
): Promise<ApplyHandoffResult> {
	if (decision === 'dismiss') {
		return {
			ok: true,
			appliedIdentity: false,
			importedGames: 0,
			importedPendingGames: 0,
			totalLocalGames: payload.totalLocalGames,
			omittedLocalGames: payload.omittedLocalGames,
			omittedPendingGames: payload.omittedPendingGames,
		};
	}

	let appliedIdentity = false;
	if (decision === 'use-incoming') {
		const incoming = await applyIncomingIdentityAndPrefs(payload, options);
		if (!incoming.ok) return incoming;
		appliedIdentity = incoming.appliedIdentity;
	}

	const mergeResult = await mergeLocalGames(payload.localGames, payload.guestId);
	if (!mergeResult.ok) {
		return { ok: false, reason: 'games-write-failed' };
	}
	const { importedGames, importedPendingGames } = mergeResult;
	mergeFollowIntentPins(payload.followIntent);
	mergeFriendInvite(payload.friendInvite, payload.sourceOrigin, options.targetOrigin);

	if (importedGames > 0) {
		await localGamesStore.load();
	}
	if (importedPendingGames > 0 && isLiveEnabled()) {
		void flushOutbox();
	}

	return {
		ok: true,
		appliedIdentity,
		importedGames,
		importedPendingGames,
		totalLocalGames: payload.totalLocalGames,
		omittedLocalGames: payload.omittedLocalGames,
		omittedPendingGames: payload.omittedPendingGames,
	};
}

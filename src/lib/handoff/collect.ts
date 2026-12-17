/**
 * Pure persistence readers for collecting legacy guest state during cross-origin hand-off (#298,
 * #300). Kept separate from app stores and ingest outbox so the lightweight `fortemate.com`
 * redirect shim can bundle it without pulling game or API modules.
 */
import { getAllLocalGames, type LocalGameRecord } from '#lib/localGamesDB.js';
import { peekGuestId } from '#lib/ingest/guestIdentity.js';
import { FOLLOW_INTENT_KEY, MAX_PINNED } from '#lib/live/followIntent.js';
import { FRIEND_INVITE_STORAGE_KEY } from '#lib/live/friendInvite.js';
import {
	HANDOFF_MAX_ONBOARDED,
	HANDOFF_MAX_VALUE_CHARS,
	HANDOFF_ONBOARDED_PREFIX,
	HANDOFF_PREF_KEYS,
	retargetInviteUrl,
	type FriendInviteRecord,
	type GuestHandoffSnapshot,
} from './payload.js';

export function readLocalStorageMap(): Record<string, string> {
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

export function readFollowIntentPins(): string[] {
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

export function readFriendInvite(
	sourceOrigin: string,
	targetOrigin: string,
): FriendInviteRecord | null {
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

export function hasSnapshotState(snapshot: GuestHandoffSnapshot): boolean {
	return (
		snapshot.guestId !== null ||
		Object.keys(snapshot.localStorage).length > 0 ||
		snapshot.localGames.length > 0 ||
		snapshot.followIntent.length > 0 ||
		snapshot.friendInvite !== null
	);
}

import { HANDOFF_ONBOARDED_PREFIX, HANDOFF_PREF_KEYS } from '#lib/handoff/payload.js';
import { peekGuestId } from '#lib/ingest/guestIdentity.js';
import { FOLLOW_INTENT_KEY } from '#lib/live/followIntent.js';
import { FRIEND_INVITE_STORAGE_KEY } from '#lib/live/friendInvite.js';

function hasTransferableLocalStorage(): boolean {
	if (typeof localStorage === 'undefined') return false;
	try {
		if (HANDOFF_PREF_KEYS.some((key) => localStorage.getItem(key) !== null)) return true;
		for (let i = 0; i < localStorage.length; i++) {
			if (localStorage.key(i)?.startsWith(HANDOFF_ONBOARDED_PREFIX)) return true;
		}
	} catch {
		// Blocked storage: fall back to direct navigation.
	}
	return false;
}

function hasTransferableSessionStorage(): boolean {
	if (typeof sessionStorage === 'undefined') return false;
	try {
		return (
			sessionStorage.getItem(FOLLOW_INTENT_KEY) !== null ||
			sessionStorage.getItem(FRIEND_INVITE_STORAGE_KEY) !== null
		);
	} catch {
		return false;
	}
}

/**
 * Intercepts unmodified primary-button navigation to `play.fortemate.com` when transferable legacy
 * state exists on `fortemate.com`, routing through the local path so `redirect.html` migrates it.
 */
export function interceptPlayLinkForHandoff(event: MouseEvent, localPath: string): void {
	if (
		event.defaultPrevented ||
		event.button !== 0 ||
		event.metaKey ||
		event.ctrlKey ||
		event.shiftKey ||
		event.altKey
	) {
		return;
	}
	const hasState =
		peekGuestId() !== null || hasTransferableLocalStorage() || hasTransferableSessionStorage();
	if (!hasState) return;
	event.preventDefault();
	window.location.assign(localPath);
}

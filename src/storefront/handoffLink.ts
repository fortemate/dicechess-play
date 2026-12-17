import { peekGuestId } from '#lib/ingest/guestIdentity.js';

/**
 * Intercepts unmodified primary-button navigation to `play.fortemate.com` when a legacy guest ID
 * exists on `fortemate.com`, routing through the local path so `redirect.html` migrates guest
 * state first.
 */
export function interceptPlayLinkForHandoff(event: MouseEvent, localPath: string): void {
	if (
		event.defaultPrevented ||
		event.button !== 0 ||
		event.metaKey ||
		event.ctrlKey ||
		event.shiftKey ||
		event.altKey ||
		peekGuestId() === null
	) {
		return;
	}
	event.preventDefault();
	window.location.assign(localPath);
}

import { collectGuestSnapshot, hasSnapshotState } from '#lib/handoff/collect.js';
import { HANDOFF_TARGET_ORIGIN } from '#lib/handoff/config.js';
import { buildDirectTargetUrl, buildHandoffUrl, packHandoffPayload } from '#lib/handoff/payload.js';
import { retireServiceWorkers } from '#lib/pwaUpdate.js';
import { DEFAULT_PLAY_ORIGIN, SITE_ORIGIN } from '#lib/rules/seo.js';
import { REDIRECTS, type OldRoute } from '#lib/shell/redirects.js';

function resolveRedirectSourceUrl(): URL {
	const current = new URL(window.location.href);
	const normalized =
		current.pathname.length > 1 && current.pathname.endsWith('/')
			? current.pathname.slice(0, -1)
			: current.pathname;
	if (normalized in REDIRECTS) {
		return new URL(REDIRECTS[normalized as OldRoute], current.origin);
	}
	return current;
}

async function runRedirect(): Promise<void> {
	void retireServiceWorkers(() => false);
	const targetOrigin = HANDOFF_TARGET_ORIGIN ?? DEFAULT_PLAY_ORIGIN;
	const sourceUrl = resolveRedirectSourceUrl();
	try {
		const sourceOrigin = window.location.origin || SITE_ORIGIN;
		const snapshot = await collectGuestSnapshot(sourceOrigin, targetOrigin);
		const nextUrl = hasSnapshotState(snapshot)
			? buildHandoffUrl(targetOrigin, sourceUrl, (await packHandoffPayload(snapshot)).token)
			: buildDirectTargetUrl(targetOrigin, sourceUrl);
		window.location.replace(nextUrl);
	} catch {
		window.location.replace(buildDirectTargetUrl(targetOrigin, sourceUrl));
	}
}

await runRedirect();

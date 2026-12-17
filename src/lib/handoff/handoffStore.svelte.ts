/**
 * Coordinates cross-origin guest hand-off on both the sender (`fortemate.com`) and the receiver
 * (`play.fortemate.com`) (#298).
 */
import { browser } from '$app/env';
import { authStore } from '#lib/authStore.svelte.js';
import { peekGuestId } from '#lib/ingest/guestIdentity.js';
import { SITE_ORIGIN } from '#lib/rules/seo.js';
import { m } from '#lib/paraglide/messages.js';
import { playerGamesStore } from '#lib/stores/playerGamesStore.svelte.js';
import { playerOpponentsStore } from '#lib/stores/playerOpponentsStore.svelte.js';
import { toastStore } from '#lib/toastStore.svelte.js';
import { HANDOFF_SOURCE_ORIGINS, HANDOFF_TARGET_ORIGIN } from './config.js';
import {
	buildDirectTargetUrl,
	buildHandoffUrl,
	decodeHandoffPayload,
	packHandoffPayload,
	stripHandoffFromHash,
	type GuestHandoffPayload,
	type GuestHandoffSnapshot,
} from './payload.js';
import {
	applyGuestHandoff,
	classifyHandoff,
	collectGuestSnapshot,
	inspectTargetState,
	type ConflictDecision,
	type HandoffConflictReason,
	type TargetStateSummary,
} from './storage.js';

export interface PendingBootstrapHandoff {
	token: string;
	referrer: string;
}

export interface PendingHandoffConflict {
	payload: GuestHandoffPayload;
	reason: HandoffConflictReason;
	targetState: TargetStateSummary;
}

export interface HandoffOmissionNotice {
	carried: number;
	omitted: number;
	pendingOmitted: number;
}

declare global {
	interface Window {
		__dcPendingHandoff?: PendingBootstrapHandoff;
	}
}

const STAY_ON_LEGACY_PATHS = new Set(['/rules', '/licenses', '/robots.txt', '/sitemap.xml']);

export function isAutoHandoffPath(pathname: string, standalone: boolean): boolean {
	const normalized =
		pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
	if (normalized === '/') return standalone;
	if (STAY_ON_LEGACY_PATHS.has(normalized)) return false;
	return !normalized.startsWith('/reddit/');
}

function hasSnapshotState(snapshot: GuestHandoffSnapshot): boolean {
	return (
		snapshot.guestId !== null ||
		Object.keys(snapshot.localStorage).length > 0 ||
		snapshot.localGames.length > 0 ||
		snapshot.followIntent.length > 0 ||
		snapshot.friendInvite !== null
	);
}

class GuestHandoffStore {
	hydrating = $state(false);
	transferring = $state(false);
	pendingConflict = $state.raw<PendingHandoffConflict | null>(null);
	notice = $state.raw<HandoffOmissionNotice | null>(null);
	appliedVersion = $state(0);

	private receiverPromise: Promise<void> | null = null;
	private receiverSettled = false;

	private consumeBootPending(): PendingBootstrapHandoff | null {
		if (!browser || typeof window === 'undefined') return null;
		const stashed = window.__dcPendingHandoff;
		if (stashed) {
			delete window.__dcPendingHandoff;
			return stashed;
		}
		const { token, cleanHash } = stripHandoffFromHash(window.location.hash);
		if (!token) return null;
		try {
			const cleanUrl = `${window.location.pathname}${window.location.search}${cleanHash}`;
			window.history.replaceState(window.history.state, '', cleanUrl);
		} catch {
			// Ignore history restriction in non-standard frames.
		}
		return { token, referrer: document.referrer || '' };
	}

	/** Synchronously captures any stashed hand-off token and hydrates storage before children mount. */
	initReceiver(): Promise<void> {
		if (this.receiverPromise) return this.receiverPromise;
		if (this.receiverSettled) return Promise.resolve();

		const pending = this.consumeBootPending();
		if (!pending || HANDOFF_SOURCE_ORIGINS.length === 0) {
			this.receiverSettled = true;
			return Promise.resolve();
		}

		// Snapshot the target guestId synchronously before child components call getGuestId().
		const initialGuestId = peekGuestId();
		this.hydrating = true;
		this.receiverPromise = this.processIncoming(pending, initialGuestId).finally(() => {
			this.hydrating = false;
			this.receiverSettled = true;
		});
		return this.receiverPromise;
	}

	private async processIncoming(
		pending: PendingBootstrapHandoff,
		initialGuestId: string | null,
	): Promise<void> {
		const decoded = await decodeHandoffPayload(pending.token, {
			allowedSourceOrigins: HANDOFF_SOURCE_ORIGINS,
		});
		if (!decoded.ok) return;

		const targetState = await inspectTargetState(initialGuestId);
		const decision = classifyHandoff({
			payload: decoded.payload,
			referrer: pending.referrer,
			allowedSourceOrigins: HANDOFF_SOURCE_ORIGINS,
			targetState,
		});

		if (decision.kind === 'reject' || decision.kind === 'noop') return;
		if (decision.kind === 'confirm') {
			this.pendingConflict = {
				payload: decoded.payload,
				reason: decision.reason,
				targetState,
			};
			return;
		}

		const result = await applyGuestHandoff(decoded.payload, 'use-incoming', {
			preserveExistingPrefs: decision.preserveExistingPrefs,
			previousTargetGuestId: initialGuestId,
			targetOrigin: window.location.origin,
		});
		if (!result.ok) {
			this.pendingConflict = {
				payload: decoded.payload,
				reason: 'existing-data',
				targetState,
			};
			toastStore.error(m.handoff_toast_failed());
			return;
		}
		this.recordOmissionNotice(
			result.totalLocalGames,
			result.omittedLocalGames,
			result.omittedPendingGames,
		);
		this.refreshIdentityScopedStores(result.appliedIdentity);
		this.appliedVersion++;
	}

	async resolveConflict(decision: ConflictDecision): Promise<void> {
		const conflict = this.pendingConflict;
		if (!conflict) return;

		if (decision === 'dismiss') {
			this.pendingConflict = null;
			return;
		}

		const result = await applyGuestHandoff(conflict.payload, decision, {
			preserveExistingPrefs: false,
			previousTargetGuestId: conflict.targetState.guestId,
			targetOrigin: window.location.origin,
		});
		if (!result.ok) {
			toastStore.error(m.handoff_toast_failed());
			return;
		}
		this.pendingConflict = null;
		this.recordOmissionNotice(
			result.totalLocalGames,
			result.omittedLocalGames,
			result.omittedPendingGames,
		);
		this.refreshIdentityScopedStores(result.appliedIdentity);
		this.appliedVersion++;

		if (decision === 'use-incoming') {
			toastStore.success(m.handoff_toast_switched());
		} else {
			toastStore.success(m.handoff_toast_merged_games({ count: result.importedGames }));
		}
	}

	private refreshIdentityScopedStores(appliedIdentity: boolean): void {
		if (!appliedIdentity) return;
		authStore.notifyGuestIdentityChanged();
		if (authStore.status === 'signed-in') return;
		playerOpponentsStore.reset();
		void playerOpponentsStore.load();
		if (playerGamesStore.loaded || playerGamesStore.loading) {
			void playerGamesStore.reload();
		} else {
			playerGamesStore.reset();
		}
	}

	private recordOmissionNotice(total: number, omitted: number, pendingOmitted: number): void {
		if (omitted <= 0) return;
		this.notice = {
			carried: Math.max(0, total - omitted),
			omitted,
			pendingOmitted,
		};
	}

	dismissNotice(): void {
		this.notice = null;
	}

	async startHandoff(options?: {
		pathOverride?: string;
		cancelIfHeld?: () => boolean;
		replace?: boolean;
	}): Promise<void> {
		if (!browser || typeof window === 'undefined' || this.transferring || !HANDOFF_TARGET_ORIGIN) {
			return;
		}
		const pathOverride = options?.pathOverride;
		const cancelIfHeld = options?.cancelIfHeld;
		const navigate = (url: string) => {
			if (options?.replace) window.location.replace(url);
			else window.location.assign(url);
		};
		this.transferring = true;
		try {
			const sourceOrigin = window.location.origin || SITE_ORIGIN;
			const snapshot = await collectGuestSnapshot(sourceOrigin, HANDOFF_TARGET_ORIGIN);
			const token = hasSnapshotState(snapshot) ? (await packHandoffPayload(snapshot)).token : null;
			if (cancelIfHeld?.()) {
				this.transferring = false;
				return;
			}
			const nextUrl = token
				? buildHandoffUrl(HANDOFF_TARGET_ORIGIN, window.location.href, token, pathOverride)
				: buildDirectTargetUrl(HANDOFF_TARGET_ORIGIN, window.location.href, pathOverride);
			navigate(nextUrl);
		} catch {
			this.transferring = false;
			if (!cancelIfHeld) {
				toastStore.error(m.handoff_toast_collect_failed());
				return;
			}
			if (!cancelIfHeld() && HANDOFF_TARGET_ORIGIN) {
				const fallback = buildDirectTargetUrl(
					HANDOFF_TARGET_ORIGIN,
					window.location.href,
					pathOverride,
				);
				navigate(fallback);
			}
		}
	}
}

export const guestHandoffStore = new GuestHandoffStore();

import { describe, expect, it } from 'vitest';
import type { Breadcrumb, ErrorEvent } from '@sentry/sveltekit';
import {
	dropSelfHealingChunkErrors,
	scrubHandoffSecrets,
	scrubSentryBreadcrumb,
	scrubSentryEvent,
	type SelfHealHost,
} from './sentryFilters';
import { RELOADED_AT_KEY } from './staleBundleRecovery';

const TIME_ORIGIN = 1_000_000;

function hostWithReloadAt(reloadedAt: string | null): SelfHealHost {
	return {
		sessionStorage: { getItem: (key) => (key === RELOADED_AT_KEY ? reloadedAt : null) },
		timeOrigin: TIME_ORIGIN,
	};
}

function chunkError(value: string): ErrorEvent {
	return { type: undefined, exception: { values: [{ type: 'TypeError', value }] } };
}

describe('dropSelfHealingChunkErrors', () => {
	it('drops a chunk failure while the recovery reload is still pending', () => {
		const event = chunkError('Failed to fetch dynamically imported module: https://x/_app/a.js');
		expect(
			dropSelfHealingChunkErrors(event, {}, hostWithReloadAt(`${TIME_ORIGIN + 5}`)),
		).toBeNull();
	});

	it.each([
		'error loading dynamically imported module',
		'Importing a module script failed.',
		'Unable to preload CSS for /_app/immutable/assets/x.css',
	])('recognises the same failure worded as %j', (message) => {
		const host = hostWithReloadAt(`${TIME_ORIGIN + 5}`);
		expect(dropSelfHealingChunkErrors(chunkError(message), {}, host)).toBeNull();
	});

	it('keeps a chunk failure that already survived a reload', () => {
		// Written by the previous document: the reload happened and the import broke again.
		const event = chunkError('Failed to fetch dynamically imported module: https://x/_app/a.js');
		expect(dropSelfHealingChunkErrors(event, {}, hostWithReloadAt(`${TIME_ORIGIN - 5}`))).toBe(
			event,
		);
	});

	it('keeps a chunk failure when no reload was ever attempted', () => {
		const event = chunkError('Failed to fetch dynamically imported module: https://x/_app/a.js');
		expect(dropSelfHealingChunkErrors(event, {}, hostWithReloadAt(null))).toBe(event);
	});

	it('keeps everything that is not a chunk failure', () => {
		const event = chunkError('Cannot read properties of undefined (reading "applyMove")');
		expect(dropSelfHealingChunkErrors(event, {}, hostWithReloadAt(`${TIME_ORIGIN + 5}`))).toBe(
			event,
		);
	});

	it('matches the message on an event that carries no exception', () => {
		const event: ErrorEvent = { type: undefined, message: 'Importing a module script failed.' };
		expect(
			dropSelfHealingChunkErrors(event, {}, hostWithReloadAt(`${TIME_ORIGIN + 5}`)),
		).toBeNull();
	});

	it('reports rather than swallows when the sessionStorage getter itself throws', () => {
		// A document with an opaque origin throws on property ACCESS, before getItem is reached. A
		// `beforeSend` that throws would take reporting down with it, so it must still return.
		const event = chunkError('Failed to fetch dynamically imported module: https://x/_app/a.js');
		const host: SelfHealHost = {
			get sessionStorage(): Pick<Storage, 'getItem'> {
				throw new Error('SecurityError');
			},
			timeOrigin: TIME_ORIGIN,
		};
		expect(dropSelfHealingChunkErrors(event, {}, host)).toBe(event);
	});

	it('reports rather than swallows when sessionStorage is unreadable', () => {
		const event = chunkError('Failed to fetch dynamically imported module: https://x/_app/a.js');
		const host: SelfHealHost = {
			sessionStorage: {
				getItem: () => {
					throw new Error('SecurityError');
				},
			},
			timeOrigin: TIME_ORIGIN,
		};
		expect(dropSelfHealingChunkErrors(event, {}, host)).toBe(event);
	});
});

describe('handoff Sentry scrubbing', () => {
	it('redacts dc-handoff fragment tokens and guest credentials from events and breadcrumbs', () => {
		const tokenUrl =
			'https://play.fortemate.com/play?tab=friend#dc-handoff=v1u.eyJndWVzdElkIjoiZ3Vlc3Q6MDE5In0';
		const guestId = 'guest:019c8e2a-7b30-7000-8000-00000000000a';

		expect(scrubHandoffSecrets(`${tokenUrl} ${guestId}`)).toBe(
			'https://play.fortemate.com/play?tab=friend#dc-handoff=[redacted] guest:[redacted]',
		);

		const scrubbedEvent = scrubSentryEvent({
			type: undefined,
			message: `Handoff failed for ${guestId}`,
			request: { url: tokenUrl },
			extra: { nested: { id: guestId } },
		});
		expect(scrubbedEvent.message).toBe('Handoff failed for guest:[redacted]');
		expect(scrubbedEvent.request?.url).toContain('dc-handoff=[redacted]');
		expect(scrubbedEvent.extra).toEqual({ nested: { id: 'guest:[redacted]' } });

		const crumb: Breadcrumb = {
			category: 'navigation',
			data: { from: 'https://fortemate.com/me', to: tokenUrl },
		};
		expect(scrubSentryBreadcrumb(crumb).data?.to).toContain('dc-handoff=[redacted]');
	});
});

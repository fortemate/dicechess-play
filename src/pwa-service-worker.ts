/// <reference lib="webworker" />

import { cacheNames, clientsClaim } from '@vite-pwa/workbox-swkit/core';
import {
	PrecacheController,
	PrecacheRoute,
	type PrecacheEntry,
} from '@vite-pwa/workbox-swkit/precaching';
import { NavigationRoute, registerRoute } from '@vite-pwa/workbox-swkit/routing';

declare const self: ServiceWorkerGlobalScope & {
	__WB_MANIFEST: Array<PrecacheEntry | string>;
};

const manifest = self.__WB_MANIFEST;
const shell = manifest.find((entry) => typeof entry !== 'string' && entry.url === 'index.html');
const version = typeof shell === 'object' ? shell.revision : undefined;
const precache = new PrecacheController();
precache.addToCacheList(manifest);
const manifestRecord = new URL('__pwa_precache_manifest__', self.registration.scope).href;

clientsClaim();
self.addEventListener('install', (event) => event.waitUntil(precache.install(event)));
self.addEventListener('activate', (event) => event.waitUntil(keepPreviousPrecache()));
registerRoute(new PrecacheRoute(precache));
registerRoute(new NavigationRoute(precache.createHandlerBoundToURL('index.html')));
registerRoute(
	({ sameOrigin, url }) => sameOrigin && url.pathname.startsWith('/_app/immutable/'),
	async ({ request }) =>
		(await caches.match(request, { cacheName: cacheNames.precache, ignoreSearch: true })) ??
		fetch(request),
);

async function keepPreviousPrecache() {
	const cache = await caches.open(cacheNames.precache);
	const current = [...precache.getURLsToCacheKeys().values()];
	const previous = await cache.match(manifestRecord);
	// A window can still receive the previous shell just before activation. Keep
	// that generation until the next handover rather than deleting it on claim.
	if (previous) {
		const keep = new Set([manifestRecord, ...current, ...((await previous.json()) as string[])]);
		await Promise.all(
			(await cache.keys())
				.filter(({ url }) => !keep.has(url))
				.map((request) => cache.delete(request)),
		);
	}
	await cache.put(manifestRecord, new Response(JSON.stringify(current)));
}

// Legacy SKIP_WAITING messages are deliberately ignored. Those clients can
// finish their games and close normally, letting the browser activate.
const CHECK_UPDATE = 'dc-pwa-check-v1';
const PREPARE_UPDATE = 'dc-pwa-prepare-v1';
const COMMIT_UPDATE = 'dc-pwa-commit-v1';
const CANCEL_UPDATE = 'dc-pwa-cancel-v1';
let updateAttempt: Promise<void> | undefined;

function ask(client: Client, type: string, attempt: string) {
	return new Promise<boolean>((resolve) => {
		const channel = new MessageChannel();
		const timeout = setTimeout(() => {
			channel.port1.close();
			resolve(false);
		}, 600);
		channel.port1.onmessage = ({ data }) => {
			clearTimeout(timeout);
			channel.port1.close();
			resolve(data === true);
		};
		client.postMessage({ type, attempt }, [channel.port2]);
	});
}

async function requestUpdate() {
	const options = { type: 'window', includeUncontrolled: true } as const;
	const windows = await self.clients.matchAll(options);
	const attempt = crypto.randomUUID();
	const ready = await Promise.all(windows.map((client) => ask(client, CHECK_UPDATE, attempt)));
	if (!windows.length || !ready.every(Boolean)) return;

	let activationRequested = false;
	try {
		const prepared = await Promise.all(
			windows.map((client) => ask(client, PREPARE_UPDATE, attempt)),
		);
		if (!prepared.every(Boolean)) return;
		const committed = await Promise.all(
			windows.map((client) => ask(client, COMMIT_UPDATE, attempt)),
		);
		if (!committed.every(Boolean)) return;

		const bound = new Set(windows.map(({ id }) => id));
		const current = await self.clients.matchAll(options);
		if (current.some(({ id }) => !bound.has(id))) return;
		// Request activation without tying the message lifetime to the transition.
		void self.skipWaiting().catch(() => {
			windows.forEach((client) => client.postMessage({ type: CANCEL_UPDATE, attempt }));
		});
		activationRequested = true;
	} finally {
		if (!activationRequested) {
			windows.forEach((client) => client.postMessage({ type: CANCEL_UPDATE, attempt }));
		}
	}
}

self.addEventListener('message', (event) => {
	const source = event.source;
	if (!source || !('id' in source) || source.type !== 'window') return;
	if (event.data?.type === 'dc-pwa-version-v1') {
		event.ports[0]?.postMessage(version);
		event.ports[0]?.close();
		return;
	}
	if (event.data?.type !== 'dc-pwa-request-update-v1') return;
	updateAttempt ??= requestUpdate()
		.catch(() => {})
		.finally(() => (updateAttempt = undefined));
	event.waitUntil(updateAttempt);
});

/// <reference lib="webworker" />

import { cacheNames, clientsClaim } from '@vite-pwa/workbox-swkit/core';
import {
	PrecacheController,
	PrecacheRoute,
	type PrecacheEntry,
} from '@vite-pwa/workbox-swkit/precaching';
import { NavigationRoute, registerRoute } from '@vite-pwa/workbox-swkit/routing';
import { attachUpdateHandshake } from './lib/pwaUpdateHandshake';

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
attachUpdateHandshake(self, version);

/// <reference lib="webworker" />

import { attachUpdateHandshake } from './lib/pwaUpdateHandshake';

/**
 * Self-retiring service worker shipped on `fortemate.com` once the game moves to
 * `play.fortemate.com` (#299). Precaches nothing, intercepts no fetches, respects active tabs'
 * polite update handshake before activating, and clears every cache + unregisters itself on
 * activation so returning visitors reach the live cutover bundle.
 */
declare const self: ServiceWorkerGlobalScope;

attachUpdateHandshake(self, 'retired');

async function retire(): Promise<void> {
	const cacheNames = await caches.keys();
	await Promise.all(cacheNames.map((name) => caches.delete(name)));
	await self.clients.claim();
	await self.registration.unregister();
}

self.addEventListener('activate', (event) => {
	event.waitUntil(retire());
});

import { PWA_REQUEST_UPDATE } from './pwaUpdateHandshake.js';

declare const __PLAY_PWA_VERSION__: string;

/**
 * Follow the native waiting slot and controller lifecycle. The waiting worker
 * asks every tab to check local game/save holds and prepare before activation.
 */
export function attachPwaUpdate(isHeld: () => boolean) {
	const workers = navigator.serviceWorker;
	if (!workers) return;
	let controller = workers.controller;
	let registration: ServiceWorkerRegistration | undefined;
	let prepared:
		{ attempt: string; timeout: number; wasInert: boolean; worker: ServiceWorker } | undefined;
	let reloadWorker: ServiceWorker | null = null;
	let reloading = false;
	let updateCheck: Promise<void> | undefined;

	function release() {
		if (!prepared) return;
		window.clearTimeout(prepared.timeout);
		prepared.worker.removeEventListener('statechange', releaseIfRedundant);
		document.body.inert = prepared.wasInert;
		prepared = undefined;
	}

	function releaseIfRedundant() {
		if (prepared?.worker.state === 'redundant') release();
	}

	function advance() {
		if (reloadWorker?.state === 'activated') {
			if (isHeld() || reloading) return;
			reloading = true;
			window.location.reload();
		} else if (!isHeld() && !prepared && !reloading) {
			registration?.waiting?.postMessage({ type: 'dc-pwa-request-update-v1' });
		}
	}

	function check() {
		if (!registration || document.visibilityState === 'hidden') return;
		updateCheck ??= registration
			.update()
			.then(advance, () => {})
			.finally(() => (updateCheck = undefined));
	}

	function watchInstalling() {
		registration?.installing?.addEventListener('statechange', advance);
	}

	function checkControllerVersion() {
		const worker = workers.controller;
		if (!worker) return;
		const channel = new MessageChannel();
		const timeout = window.setTimeout(() => channel.port1.close(), 1000);
		channel.port1.onmessage = ({ data }) => {
			window.clearTimeout(timeout);
			channel.port1.close();
			// An old shell can finish booting after the new worker has already claimed it.
			if (
				workers.controller === worker &&
				typeof data === 'string' &&
				data !== __PLAY_PWA_VERSION__
			) {
				reloadWorker = worker;
				worker.addEventListener('statechange', advance);
				advance();
			}
		};
		worker.postMessage({ type: 'dc-pwa-version-v1' }, [channel.port2]);
	}

	workers.addEventListener('message', (event: MessageEvent) => {
		const data = event.data;
		const candidate = registration?.waiting;
		if (!data || !candidate || event.source !== candidate) return;
		if (data.type === 'dc-pwa-cancel-v1') {
			if (prepared?.attempt === data.attempt) release();
			return;
		}
		const port = event.ports[0];
		if (
			!port ||
			(data.type !== 'dc-pwa-check-v1' &&
				data.type !== 'dc-pwa-prepare-v1' &&
				data.type !== 'dc-pwa-commit-v1')
		)
			return;
		let ready = !isHeld() && !prepared && !reloading;
		if (data.type === 'dc-pwa-commit-v1') {
			ready = !!prepared && prepared.attempt === data.attempt && !isHeld() && !reloading;
			// After the activation request, Chromium can still be draining fetches
			// on the old worker. Keep the page idle until activation or cancellation.
			if (ready && prepared) window.clearTimeout(prepared.timeout);
		}
		if (ready && data.type === 'dc-pwa-prepare-v1') {
			prepared = {
				attempt: data.attempt,
				timeout: window.setTimeout(release, 3000),
				wasInert: document.body.inert,
				worker: candidate,
			};
			candidate.addEventListener('statechange', releaseIfRedundant);
			document.body.inert = true;
		}
		port.postMessage(ready);
		port.close();
	});

	workers.addEventListener('controllerchange', () => {
		const next = workers.controller;
		if (next && ((controller && next !== controller) || prepared?.worker === next)) {
			reloadWorker = next;
			next.addEventListener('statechange', advance);
		}
		controller = next;
		advance();
	});

	void workers
		.register('/sw.js', { scope: '/', updateViaCache: 'none' })
		.then((current) => {
			registration = current;
			current.addEventListener('updatefound', watchInstalling);
			watchInstalling();
			checkControllerVersion();
			advance();
		})
		.catch(() => {
			// A browser can deny storage or the first installation can be offline.
			// Leave the current app usable; the browser can register at next boot.
		});
	window.setInterval(advance, 2000);
	window.setInterval(check, 60_000);
	document.addEventListener('visibilitychange', check);

	return {
		advance,
		get preparing() {
			return !!prepared;
		},
	};
}

async function retireRegistration(registration: ServiceWorkerRegistration): Promise<boolean> {
	if (registration.active && typeof registration.update === 'function') {
		await registration.update().catch(() => {});
		registration.waiting?.postMessage({ type: PWA_REQUEST_UPDATE });
		return true;
	}
	await registration.unregister();
	return false;
}

/**
 * Unregister inactive service workers and trigger polite retirement when an active worker still
 * coordinates open holding tabs (#299).
 */
export async function retireServiceWorkers(): Promise<void> {
	let hasActiveLegacyWorker = false;
	if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
		try {
			const registrations = await navigator.serviceWorker.getRegistrations();
			const activeStates = await Promise.all(registrations.map(retireRegistration));
			hasActiveLegacyWorker = activeStates.some(Boolean);
		} catch {
			// Ignore storage or service-worker access denials in restricted contexts.
		}
	}
	if (hasActiveLegacyWorker || typeof caches === 'undefined') return;
	try {
		const keys = await caches.keys();
		await Promise.all(keys.map((key) => caches.delete(key)));
	} catch {
		// Ignore Cache Storage denials.
	}
}

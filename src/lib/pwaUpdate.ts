import {
	PWA_CANCEL_UPDATE,
	PWA_CHECK_UPDATE,
	PWA_COMMIT_UPDATE,
	PWA_PREPARE_UPDATE,
	PWA_REQUEST_UPDATE,
	PWA_VERSION_QUERY,
} from './pwaUpdateHandshake.js';

declare const __PLAY_PWA_VERSION__: string;

interface PreparedHandshake {
	attempt: string;
	timeout: number;
	wasInert: boolean;
	worker: ServiceWorker;
}

function isHandshakeQuery(type: unknown): boolean {
	return type === PWA_CHECK_UPDATE || type === PWA_PREPARE_UPDATE || type === PWA_COMMIT_UPDATE;
}

function attachWindowHandshake(
	workers: ServiceWorkerContainer,
	options: {
		getCandidate: (source: MessageEventSource | null) => ServiceWorker | null;
		isHeld: () => boolean;
		isReloading: () => boolean;
		lockBodyOnCommit: boolean;
	},
) {
	let prepared: PreparedHandshake | undefined;

	function release() {
		if (!prepared) return;
		window.clearTimeout(prepared.timeout);
		prepared.worker.removeEventListener('statechange', releaseIfFinished);
		document.body.inert = prepared.wasInert;
		prepared = undefined;
	}

	function releaseIfFinished() {
		const state = prepared?.worker.state;
		if (state === 'redundant' || (!options.lockBodyOnCommit && state === 'activated')) {
			release();
		}
	}

	function onMessage(event: MessageEvent) {
		const data = event.data;
		const candidate = options.getCandidate(event.source);
		if (!data || !candidate) return;
		if (data.type === PWA_CANCEL_UPDATE) {
			if (prepared?.attempt === data.attempt) release();
			return;
		}
		const port = event.ports[0];
		if (!port || !isHandshakeQuery(data.type)) return;
		const idle = !options.isHeld() && !options.isReloading();
		let ready = idle && !prepared;
		if (data.type === PWA_COMMIT_UPDATE) {
			ready = !!prepared && prepared.attempt === data.attempt && idle;
			// After activation is requested, Chromium may still drain fetches on the old worker;
			// keep reloading pages inert until activation/reload, or let non-reloading pages clear.
			if (ready && prepared && options.lockBodyOnCommit) {
				window.clearTimeout(prepared.timeout);
			}
		}
		if (ready && data.type === PWA_PREPARE_UPDATE) {
			prepared = {
				attempt: data.attempt,
				timeout: window.setTimeout(release, 3000),
				wasInert: document.body.inert,
				worker: candidate,
			};
			candidate.addEventListener?.('statechange', releaseIfFinished);
			document.body.inert = true;
		}
		port.postMessage(ready);
		port.close();
	}

	if (typeof workers.addEventListener === 'function') {
		workers.addEventListener('message', onMessage);
	}

	return {
		detach() {
			release();
			if (typeof workers.removeEventListener === 'function') {
				workers.removeEventListener('message', onMessage);
			}
		},
		hasPrepared(worker: ServiceWorker) {
			return prepared?.worker === worker;
		},
		get preparing() {
			return !!prepared;
		},
	};
}

/**
 * Follow the native waiting slot and controller lifecycle. The waiting worker
 * asks every tab to check local game/save holds and prepare before activation.
 */
export function attachPwaUpdate(isHeld: () => boolean) {
	const workers = navigator.serviceWorker;
	if (!workers) return;
	let controller = workers.controller;
	let registration: ServiceWorkerRegistration | undefined;
	let reloadWorker: ServiceWorker | null = null;
	let reloading = false;
	let updateCheck: Promise<void> | undefined;

	const handshake = attachWindowHandshake(workers, {
		getCandidate: (source) => {
			const candidate = registration?.waiting ?? null;
			return candidate && source === candidate ? candidate : null;
		},
		isHeld,
		isReloading: () => reloading,
		lockBodyOnCommit: true,
	});

	function advance() {
		if (reloadWorker?.state === 'activated') {
			if (isHeld() || reloading) return;
			reloading = true;
			window.location.reload();
		} else if (!isHeld() && !handshake.preparing && !reloading) {
			registration?.waiting?.postMessage({ type: PWA_REQUEST_UPDATE });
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
		worker.postMessage({ type: PWA_VERSION_QUERY }, [channel.port2]);
	}

	workers.addEventListener('controllerchange', () => {
		const next = workers.controller;
		if (next && ((controller && next !== controller) || handshake.hasPrepared(next))) {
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
			return handshake.preparing;
		},
	};
}

function findWaitingWorker(
	registrations: readonly ServiceWorkerRegistration[],
	source: MessageEventSource | null,
): ServiceWorker | null {
	return registrations.find((reg) => reg.waiting && source === reg.waiting)?.waiting ?? null;
}

function watchInstallingRetirement(reg: ServiceWorkerRegistration, onUpdate: () => void): void {
	reg.addEventListener?.('updatefound', () => {
		reg.installing?.addEventListener?.('statechange', onUpdate);
	});
}

async function purgeAllCaches(): Promise<void> {
	if (typeof caches === 'undefined') return;
	try {
		const keys = await caches.keys();
		await Promise.all(keys.map((key) => caches.delete(key)));
	} catch {
		// Ignore Cache Storage denials.
	}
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
 * coordinates open holding tabs (#299), keeping this window subscribed to the update handshake and
 * retrying retirement until all legacy workers finish unregistering.
 */
export async function retireServiceWorkers(
	isHeld: () => boolean = () => false,
): Promise<() => void> {
	const tracked: ServiceWorkerRegistration[] = [];
	const workers = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
	const handshake = workers
		? attachWindowHandshake(workers, {
				getCandidate: (source) => findWaitingWorker(tracked, source),
				isHeld,
				isReloading: () => false,
				lockBodyOnCommit: false,
			})
		: undefined;

	let intervalId: number | undefined;
	let stopped = false;

	const stop = () => {
		if (stopped) return;
		stopped = true;
		if (intervalId !== undefined) window.clearInterval(intervalId);
		handshake?.detach();
	};

	if (!workers) {
		await purgeAllCaches();
		return stop;
	}

	const pollRetirement = async () => {
		if (stopped) return;
		try {
			const current = await workers.getRegistrations();
			tracked.splice(0, tracked.length, ...current);
			const active = current.filter((reg) => Boolean(reg.active));
			if (active.length === 0) {
				await Promise.all(current.map((reg) => reg.unregister().catch(() => {})));
				await purgeAllCaches();
				stop();
				return;
			}
			if (isHeld() || handshake?.preparing) return;
			for (const reg of active) {
				reg.waiting?.postMessage({ type: PWA_REQUEST_UPDATE });
			}
		} catch {
			// Ignore storage or service-worker access denials in restricted contexts.
		}
	};

	try {
		const registrations = await workers.getRegistrations();
		tracked.push(...registrations);
		const activeStates = await Promise.all(registrations.map(retireRegistration));
		if (!activeStates.some(Boolean)) {
			await purgeAllCaches();
			stop();
			return stop;
		}
		const triggerPoll = () => {
			void pollRetirement();
		};
		for (const reg of registrations) {
			watchInstallingRetirement(reg, triggerPoll);
		}
		workers.addEventListener?.('controllerchange', triggerPoll);
		intervalId = window.setInterval(triggerPoll, 2000);
	} catch {
		// Ignore storage or service-worker access denials in restricted contexts.
	}

	return stop;
}

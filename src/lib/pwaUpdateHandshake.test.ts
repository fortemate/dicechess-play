import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	attachUpdateHandshake,
	PWA_CANCEL_UPDATE,
	PWA_CHECK_UPDATE,
	PWA_COMMIT_UPDATE,
	PWA_PREPARE_UPDATE,
	PWA_REQUEST_UPDATE,
	PWA_VERSION_QUERY,
	type SwMessageEventLike,
	type SwUpdateScope,
	type SwWindowClient,
} from './pwaUpdateHandshake';
import { retireServiceWorkers } from './pwaUpdate';

function createScopeHarness(responses: Record<string, boolean>) {
	let messageHandler: ((event: SwMessageEventLike) => void) | undefined;
	const postedToWindow: unknown[] = [];

	const client: SwWindowClient = {
		id: 'win-1',
		type: 'window',
		postMessage(message: unknown, transfer?: Transferable[]) {
			postedToWindow.push(message);
			const port = transfer?.[0] as MessagePort | undefined;
			const payload = message as { type?: string };
			if (port && payload.type) {
				setTimeout(() => {
					port.postMessage(responses[payload.type!] ?? false);
				}, 0);
			}
		},
	};

	const skipWaiting = vi.fn().mockResolvedValue(undefined);
	const scope: SwUpdateScope = {
		clients: {
			matchAll: vi.fn().mockResolvedValue([client]),
		},
		skipWaiting,
		addEventListener(type, listener) {
			if (type === 'message') messageHandler = listener;
		},
	};

	return {
		scope,
		client,
		skipWaiting,
		postedToWindow,
		async dispatch(
			data: unknown,
			source: SwMessageEventLike['source'] = client,
			port?: MessagePort,
		) {
			let pending: Promise<unknown> = Promise.resolve();
			messageHandler?.({
				source,
				data: data as SwMessageEventLike['data'],
				ports: port ? [port] : [],
				waitUntil(promise) {
					pending = promise;
				},
			});
			await pending;
		},
	};
}

describe('pwaUpdateHandshake', () => {
	const originalSw = navigator.serviceWorker;
	const originalCaches = globalThis.caches;

	afterEach(() => {
		Object.defineProperty(navigator, 'serviceWorker', {
			configurable: true,
			value: originalSw,
		});
		Object.defineProperty(globalThis, 'caches', {
			configurable: true,
			value: originalCaches,
		});
		vi.restoreAllMocks();
	});

	it('answers version queries from window clients', async () => {
		const harness = createScopeHarness({});
		attachUpdateHandshake(harness.scope, 'retired');

		const channel = new MessageChannel();
		const received = new Promise<unknown>((resolve) => {
			channel.port1.onmessage = ({ data }) => resolve(data);
		});
		await harness.dispatch({ type: PWA_VERSION_QUERY }, harness.client, channel.port2);
		expect(await received).toBe('retired');
		channel.port1.close();
	});

	it('promotes via skipWaiting only after CHECK, PREPARE, and COMMIT all confirm', async () => {
		const harness = createScopeHarness({
			[PWA_CHECK_UPDATE]: true,
			[PWA_PREPARE_UPDATE]: true,
			[PWA_COMMIT_UPDATE]: true,
		});
		attachUpdateHandshake(harness.scope, 'retired');

		await harness.dispatch({ type: PWA_REQUEST_UPDATE });
		expect(harness.skipWaiting).toHaveBeenCalledOnce();
		expect(harness.postedToWindow.map((m) => (m as { type: string }).type)).toEqual([
			PWA_CHECK_UPDATE,
			PWA_PREPARE_UPDATE,
			PWA_COMMIT_UPDATE,
		]);
	});

	it('stops after CHECK without preparing or cancelling when a window holds an active game', async () => {
		const harness = createScopeHarness({
			[PWA_CHECK_UPDATE]: false,
		});
		attachUpdateHandshake(harness.scope, 'retired');

		await harness.dispatch({ type: PWA_REQUEST_UPDATE });
		expect(harness.skipWaiting).not.toHaveBeenCalled();
		expect(harness.postedToWindow.map((m) => (m as { type: string }).type)).toEqual([
			PWA_CHECK_UPDATE,
		]);
	});

	it('sends CANCEL and skips skipWaiting when COMMIT declines after PREPARE', async () => {
		const harness = createScopeHarness({
			[PWA_CHECK_UPDATE]: true,
			[PWA_PREPARE_UPDATE]: true,
			[PWA_COMMIT_UPDATE]: false,
		});
		attachUpdateHandshake(harness.scope, 'retired');

		await harness.dispatch({ type: PWA_REQUEST_UPDATE });
		expect(harness.skipWaiting).not.toHaveBeenCalled();
		expect(harness.postedToWindow.map((m) => (m as { type: string }).type)).toEqual([
			PWA_CHECK_UPDATE,
			PWA_PREPARE_UPDATE,
			PWA_COMMIT_UPDATE,
			PWA_CANCEL_UPDATE,
		]);
	});

	it('retireServiceWorkers unregisters all SW registrations and purges all caches', async () => {
		const unregisterA = vi.fn().mockResolvedValue(true);
		const unregisterB = vi.fn().mockResolvedValue(true);
		Object.defineProperty(navigator, 'serviceWorker', {
			configurable: true,
			value: {
				getRegistrations: vi
					.fn()
					.mockResolvedValue([{ unregister: unregisterA }, { unregister: unregisterB }]),
			},
		});
		const deleteCache = vi.fn().mockResolvedValue(true);
		Object.defineProperty(globalThis, 'caches', {
			configurable: true,
			value: {
				keys: vi.fn().mockResolvedValue(['workbox-precache-v2', 'runtime']),
				delete: deleteCache,
			},
		});

		await retireServiceWorkers();
		expect(unregisterA).toHaveBeenCalledOnce();
		expect(unregisterB).toHaveBeenCalledOnce();
		expect(deleteCache).toHaveBeenCalledWith('workbox-precache-v2');
		expect(deleteCache).toHaveBeenCalledWith('runtime');
	});

	it('triggers polite update handshake without deleting caches when an active worker still owns tabs', async () => {
		const unregister = vi.fn().mockResolvedValue(true);
		const update = vi.fn().mockResolvedValue(undefined);
		const waitingPostMessage = vi.fn();
		Object.defineProperty(navigator, 'serviceWorker', {
			configurable: true,
			value: {
				getRegistrations: vi.fn().mockResolvedValue([
					{
						active: { state: 'activated' },
						waiting: { postMessage: waitingPostMessage },
						update,
						unregister,
					},
				]),
			},
		});
		const deleteCache = vi.fn().mockResolvedValue(true);
		Object.defineProperty(globalThis, 'caches', {
			configurable: true,
			value: {
				keys: vi.fn().mockResolvedValue(['workbox-precache-v2']),
				delete: deleteCache,
			},
		});

		await retireServiceWorkers();
		expect(update).toHaveBeenCalledOnce();
		expect(waitingPostMessage).toHaveBeenCalledWith({ type: PWA_REQUEST_UPDATE });
		expect(unregister).not.toHaveBeenCalled();
		expect(deleteCache).not.toHaveBeenCalled();
	});
});

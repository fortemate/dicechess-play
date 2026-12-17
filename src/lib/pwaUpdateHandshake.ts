/**
 * Shared polite service-worker update handshake used by both the active app worker
 * (`src/pwa-service-worker.ts`) and the cutover retirement worker (`src/pwa-retire-service-worker.ts`)
 * so in-progress games are never aborted mid-play (#299).
 */

export const PWA_CHECK_UPDATE = 'dc-pwa-check-v1';
export const PWA_PREPARE_UPDATE = 'dc-pwa-prepare-v1';
export const PWA_COMMIT_UPDATE = 'dc-pwa-commit-v1';
export const PWA_CANCEL_UPDATE = 'dc-pwa-cancel-v1';
export const PWA_VERSION_QUERY = 'dc-pwa-version-v1';
export const PWA_REQUEST_UPDATE = 'dc-pwa-request-update-v1';

export interface SwWindowClient {
	readonly id: string;
	readonly type?: string;
	postMessage(message: unknown, transfer?: Transferable[]): void;
}

export interface SwMessageEventLike {
	readonly source: SwWindowClient | object | null;
	readonly data?: { readonly type?: unknown } | null;
	readonly ports: readonly MessagePort[];
	waitUntil(promise: Promise<unknown>): void;
}

export interface SwUpdateScope {
	readonly clients: {
		matchAll(options?: {
			type?: 'window';
			includeUncontrolled?: boolean;
		}): Promise<readonly SwWindowClient[]>;
	};
	skipWaiting(): Promise<void>;
	addEventListener(type: 'message', listener: (event: SwMessageEventLike) => void): void;
}

function askClient(client: SwWindowClient, type: string, attempt: string): Promise<boolean> {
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

async function negotiateUpdate(scope: SwUpdateScope): Promise<void> {
	const options = { type: 'window', includeUncontrolled: true } as const;
	const windows = await scope.clients.matchAll(options);
	const attempt = crypto.randomUUID();
	const ready = await Promise.all(
		windows.map((client) => askClient(client, PWA_CHECK_UPDATE, attempt)),
	);
	if (!windows.length || !ready.every(Boolean)) return;

	let activationRequested = false;
	try {
		const prepared = await Promise.all(
			windows.map((client) => askClient(client, PWA_PREPARE_UPDATE, attempt)),
		);
		if (!prepared.every(Boolean)) return;
		const committed = await Promise.all(
			windows.map((client) => askClient(client, PWA_COMMIT_UPDATE, attempt)),
		);
		if (!committed.every(Boolean)) return;

		const bound = new Set(windows.map(({ id }) => id));
		const current = await scope.clients.matchAll(options);
		if (current.some(({ id }) => !bound.has(id))) return;
		// Request activation without tying the message lifetime to the transition.
		void scope.skipWaiting().catch(() => {
			windows.forEach((client) => client.postMessage({ type: PWA_CANCEL_UPDATE, attempt }));
		});
		activationRequested = true;
	} finally {
		if (!activationRequested) {
			windows.forEach((client) => client.postMessage({ type: PWA_CANCEL_UPDATE, attempt }));
		}
	}
}

function isWindowClient(source: SwMessageEventLike['source']): source is SwWindowClient {
	if (!source || !('id' in source)) return false;
	return (source as { type?: unknown }).type === 'window';
}

export function attachUpdateHandshake(
	scope: SwUpdateScope,
	version: string | null | undefined,
): void {
	let updateAttempt: Promise<void> | undefined;

	scope.addEventListener('message', (event) => {
		if (!isWindowClient(event.source)) return;
		if (event.data?.type === PWA_VERSION_QUERY) {
			event.ports[0]?.postMessage(version);
			event.ports[0]?.close();
			return;
		}
		if (event.data?.type !== PWA_REQUEST_UPDATE) return;
		updateAttempt ??= negotiateUpdate(scope)
			.catch(() => {})
			.finally(() => (updateAttempt = undefined));
		event.waitUntil(updateAttempt);
	});
}

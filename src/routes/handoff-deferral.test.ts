import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import { createRawSnippet, tick } from 'svelte';

import type { PendingHandoffConflict } from '#lib/handoff/handoffStore.svelte.js';

const pageState = vi.hoisted(() => ({
	url: { pathname: '/practice' },
	route: { id: '/practice' as string | null },
}));

const handoffConfigMock = vi.hoisted(() => ({
	HANDOFF_AUTO: true,
	HANDOFF_TARGET_ORIGIN: 'https://play.fortemate.com',
	HANDOFF_SOURCE_ORIGINS: [] as string[],
}));

const handoffMock = vi.hoisted(() => ({
	hydrating: false,
	pendingConflict: null as PendingHandoffConflict | null,
	resolveConflict: vi.fn(),
	startHandoff: vi.fn(),
	initReceiver: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('$app/env', () => ({ browser: true }));
vi.mock('$app/navigation', () => ({ beforeNavigate: vi.fn() }));
vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`),
}));
vi.mock('$app/state', () => ({
	page: pageState,
	navigating: { to: null },
}));
vi.mock('virtual:pwa-info', () => ({ pwaInfo: null }));
vi.mock('#lib/pwaUpdate.js', () => ({
	attachPwaUpdate: () => ({ advance: vi.fn() }),
	retireServiceWorkers: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('#lib/staleBundleRecovery.js', () => ({ attachStaleBundleRecovery: vi.fn() }));
vi.mock('#lib/live/liveApi.js', () => ({ isLiveEnabled: () => false, apiBase: () => '' }));
vi.mock('#lib/rules/seo.js', async (orig) => ({
	...(await orig<typeof import('#lib/rules/seo.js')>()),
	IS_PLAY_ORIGIN: false,
}));
vi.mock('#lib/handoff/config.js', () => handoffConfigMock);
vi.mock('#lib/handoff/handoffStore.svelte.js', async (orig) => ({
	...(await orig<typeof import('#lib/handoff/handoffStore.svelte.js')>()),
	guestHandoffStore: handoffMock,
}));

import Layout from './+layout.svelte';
import { isAutoHandoffPath } from '#lib/handoff/handoffStore.svelte.js';
import { chromeStore } from '../lib/stores/chromeStore.svelte';

describe('automatic hand-off deferral during active practice', () => {
	afterEach(() => {
		cleanup();
		chromeStore.holdReload = false;
		chromeStore.pendingGameSaves = 0;
		pageState.url.pathname = '/practice';
		pageState.route.id = '/practice';
		handoffConfigMock.HANDOFF_AUTO = true;
		handoffMock.pendingConflict = null;
		handoffMock.resolveConflict.mockReset();
		handoffMock.startHandoff.mockReset();
		handoffMock.initReceiver.mockClear();
	});

	it('defers automatic hand-off while chromeStore.reloadHeld is true and fires once cleared', async () => {
		chromeStore.holdReload = true;
		render(Layout, {
			children: createRawSnippet(() => ({ render: () => '<main>Practice</main>' })),
		});
		await tick();
		expect(handoffMock.initReceiver).toHaveBeenCalledOnce();
		expect(handoffMock.startHandoff).not.toHaveBeenCalled();

		chromeStore.holdReload = false;
		await tick();
		expect(handoffMock.startHandoff).toHaveBeenCalledWith({
			pathOverride: undefined,
			cancelIfHeld: expect.any(Function),
			replace: true,
		});
	});

	it('skips mounting route children while an automatic cutover redirect is pending, and keeps stayed routes mounted', () => {
		pageState.url.pathname = '/live/game-seat-1';
		pageState.route.id = '/live/[id]';
		const redirected = render(Layout, {
			children: createRawSnippet(() => ({ render: () => '<main>Seated live route</main>' })),
		});
		expect(redirected.queryByText('Seated live route')).toBeNull();
		expect(handoffMock.startHandoff).toHaveBeenCalledWith({
			pathOverride: undefined,
			cancelIfHeld: expect.any(Function),
			replace: true,
		});
		redirected.unmount();

		handoffMock.startHandoff.mockReset();
		pageState.url.pathname = '/rules';
		pageState.route.id = '/rules';
		const stayed = render(Layout, {
			children: createRawSnippet(() => ({ render: () => '<main>Dice Chess Rules</main>' })),
		});
		expect(stayed.getByText('Dice Chess Rules')).toBeTruthy();
		expect(handoffMock.startHandoff).not.toHaveBeenCalled();
	});

	it('classifies stayed legacy pages vs application and standalone PWA paths accurately', () => {
		for (const stayedPath of [
			'/rules',
			'/rules/',
			'/licenses',
			'/licenses/',
			'/reddit/terms',
			'/reddit/privacy',
			'/robots.txt',
			'/sitemap.xml',
		]) {
			expect(isAutoHandoffPath(stayedPath, false)).toBe(false);
			expect(isAutoHandoffPath(stayedPath, true)).toBe(false);
		}
		expect(isAutoHandoffPath('/', false)).toBe(false);
		expect(isAutoHandoffPath('/', true)).toBe(true);
		expect(isAutoHandoffPath('/play', false)).toBe(true);
		expect(isAutoHandoffPath('/live/abc', false)).toBe(true);
	});

	it('gates GameShell and route children behind GuestHandoffDialog while a conflict is pending', () => {
		handoffConfigMock.HANDOFF_AUTO = false;
		handoffMock.pendingConflict = {
			reason: 'different-identity',
			payload: {
				v: 1,
				sourceOrigin: 'https://fortemate.com',
				issuedAt: 1_797_500_000_000,
				guestId: 'guest:019c8e2a-7b30-7000-8000-00000000000a',
				localStorage: {},
				localGames: [],
				followIntent: [],
				friendInvite: null,
				totalLocalGames: 0,
				omittedLocalGames: 0,
				omittedPendingGames: 0,
			},
			targetState: {
				guestId: 'guest:019c8e2a-7b30-7000-8000-00000000000b',
				hasPrefs: false,
				localGameCount: 0,
				localGameIds: new Set(),
			},
		};

		const blocked = render(Layout, {
			children: createRawSnippet(() => ({ render: () => '<main>Seated live game</main>' })),
		});
		expect(blocked.getByRole('dialog')).toBeTruthy();
		expect(blocked.queryByText('Seated live game')).toBeNull();
		blocked.unmount();

		handoffMock.pendingConflict = null;
		const unblocked = render(Layout, {
			children: createRawSnippet(() => ({ render: () => '<main>Seated live game</main>' })),
		});
		expect(unblocked.queryByRole('dialog')).toBeNull();
		expect(unblocked.getByText('Seated live game')).toBeTruthy();
	});
});

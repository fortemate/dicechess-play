import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import { createRawSnippet, tick } from 'svelte';

const handoffMock = vi.hoisted(() => ({
	hydrating: false,
	startHandoff: vi.fn(),
	initReceiver: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('$app/env', () => ({ browser: true }));
vi.mock('$app/navigation', () => ({ beforeNavigate: vi.fn() }));
vi.mock('$app/state', () => ({
	page: { url: { pathname: '/practice' } },
	navigating: { to: null },
}));
vi.mock('virtual:pwa-info', () => ({ pwaInfo: null }));
vi.mock('#lib/pwaUpdate.js', () => ({ attachPwaUpdate: () => ({ advance: vi.fn() }) }));
vi.mock('#lib/staleBundleRecovery.js', () => ({ attachStaleBundleRecovery: vi.fn() }));
vi.mock('../components/GameShell.svelte', () => import('./live/[id]/ChildStub.test.svelte'));
vi.mock('#lib/rules/seo.js', async (orig) => ({
	...(await orig<typeof import('#lib/rules/seo.js')>()),
	IS_PLAY_ORIGIN: false,
}));
vi.mock('#lib/handoff/config.js', () => ({
	HANDOFF_AUTO: true,
	HANDOFF_TARGET_ORIGIN: 'https://play.fortemate.com',
	HANDOFF_SOURCE_ORIGINS: [],
}));
vi.mock('#lib/handoff/handoffStore.svelte.js', async (orig) => ({
	...(await orig<typeof import('#lib/handoff/handoffStore.svelte.js')>()),
	guestHandoffStore: handoffMock,
}));

import Layout from './+layout.svelte';
import { chromeStore } from '../lib/stores/chromeStore.svelte';

describe('automatic hand-off deferral during active practice', () => {
	afterEach(() => {
		cleanup();
		chromeStore.holdReload = false;
		chromeStore.pendingGameSaves = 0;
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
		});
	});
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, within } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { ROUTES } from '#lib/shell/destinations.js';

/*
 * The shell of the application (#264): the header, the bottom bar of a phone, the footer and
 * the title of every page. The route on screen is whatever `page` says, so one layout is
 * rendered for each route in turn.
 */
const { pageState } = vi.hoisted(() => ({
	pageState: { url: { pathname: '/play' }, route: { id: '/play' as string | null } },
}));

vi.mock('$app/env', () => ({ browser: false }));
vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`),
}));
vi.mock('$app/state', () => ({ page: pageState }));
vi.mock('virtual:pwa-info', () => ({ pwaInfo: null }));
const auth = vi.hoisted(() => ({
	authStore: {
		refresh: vi.fn(),
		status: 'signed-out' as string,
		canSignIn: true,
		nickname: null as string | null,
		initial: '?',
		signIn: vi.fn(),
		signOut: vi.fn(),
	},
}));
vi.mock('#lib/authStore.svelte.js', () => auth);
vi.mock('#lib/live/liveApi.js', () => ({ isLiveEnabled: () => false }));

const seoMock = vi.hoisted(() => ({
	IS_PLAY_ORIGIN: false,
	CANONICAL_ORIGIN: 'https://fortemate.com',
}));
vi.mock('#lib/rules/seo.js', async (orig) => ({
	...(await orig<typeof import('#lib/rules/seo.js')>()),
	get IS_PLAY_ORIGIN() {
		return seoMock.IS_PLAY_ORIGIN;
	},
	get CANONICAL_ORIGIN() {
		return seoMock.CANONICAL_ORIGIN;
	},
}));

import Layout from './+layout.svelte';

const content = createRawSnippet(() => ({ render: () => '<div>Content</div>' }));
const show = (route: string) => {
	pageState.route.id = route;
	// A concrete address of the route: the parameters do not matter to the shell.
	pageState.url.pathname = route.replace(/\[[^\]]+\]/g, 'x');
	return render(Layout, { props: { children: content } });
};
const currentIn = (nav: HTMLElement) =>
	within(nav)
		.getAllByRole('link')
		.filter((link) => link.getAttribute('aria-current') === 'page')
		.map((link) => link.textContent?.trim());

const SHELL_ROUTES = Object.entries(ROUTES).filter(([route]) => route !== '/');

describe('+layout.svelte', () => {
	beforeEach(() => {
		seoMock.IS_PLAY_ORIGIN = false;
		auth.authStore.status = 'signed-out';
		auth.authStore.canSignIn = true;
		auth.authStore.nickname = null;
		auth.authStore.signIn.mockReset();
	});
	afterEach(() => cleanup());

	it('renders only the product page at the root, without the shell', () => {
		pageState.route.id = '/';
		pageState.url.pathname = '/';
		const children = createRawSnippet(() => ({ render: () => '<main>TV product page</main>' }));
		const { container, getByText } = render(Layout, { props: { children } });
		expect(getByText('TV product page')).toBeTruthy();
		expect(container.querySelector('nav, header, footer, button')).toBeNull();
	});

	it('lists the same four destinations in the header and in the bottom bar', () => {
		const { getAllByRole } = show('/play');
		const navs = getAllByRole('navigation', { name: 'Main' });
		expect(navs).toHaveLength(2);
		for (const nav of navs) {
			expect(
				within(nav)
					.getAllByRole('link')
					.map((link) => [link.textContent?.trim(), link.getAttribute('href')]),
			).toEqual([
				['Arena', '/arena'],
				['Play', '/play'],
				['Leaderboard', '/leaderboard'],
				['Rules', '/rules'],
			]);
		}
	});

	it.each(SHELL_ROUTES)('marks the destination of %s in both places', (route, info) => {
		const { getAllByRole } = show(route);
		const wanted = info.destination
			? [
					{ arena: 'Arena', play: 'Play', leaderboard: 'Leaderboard', rules: 'Rules' }[
						info.destination
					],
				]
			: [];
		for (const nav of getAllByRole('navigation', { name: 'Main' })) {
			expect(currentIn(nav)).toEqual(wanted);
		}
	});

	it.each(SHELL_ROUTES)('gives %s a title of its own', (route, info) => {
		show(route);
		expect(document.title).toBe(info.title());
	});

	it('has a distinct title for every route', () => {
		const titles = SHELL_ROUTES.map(([route]) => {
			const view = show(route);
			const title = document.title;
			view.unmount();
			return title;
		});
		expect(new Set(titles).size).toBe(titles.length);
	});

	it('leads from the brand to Arena, not out of the application', () => {
		const { getByRole } = show('/leaderboard');
		const brand = getByRole('link', { name: 'Fortemate: Arena' });
		expect(brand.getAttribute('href')).toBe('/arena');
		expect(brand.textContent).toContain('Fortemate');
		expect(brand.querySelector('svg')).not.toBeNull();
	});

	it('starts with a skip link to the content', () => {
		const { container, getByRole } = show('/play');
		const skip = getByRole('link', { name: 'Skip to the content' });
		expect(container.querySelector('a')).toBe(skip);
		expect(skip.getAttribute('href')).toBe('#main');
		expect(container.querySelector('main')?.id).toBe('main');
	});

	it('keeps the theme control out of the header', () => {
		const { container } = show('/play');
		const header = container.querySelector('header')!;
		expect(within(header).queryByRole('button', { name: /theme/i })).toBeNull();
		expect(within(header).queryByText(/^(System|Light|Dark)$/)).toBeNull();
	});

	it('offers to sign in only when the server said nobody is signed in and it is possible', async () => {
		const guest = show('/play');
		await fireEvent.click(guest.getByRole('button', { name: 'Sign in' }));
		expect(auth.authStore.signIn).toHaveBeenCalledOnce();
		guest.unmount();

		for (const [status, canSignIn] of [
			['loading', true],
			['unavailable', true],
			['signed-out', false],
			['signed-in', true],
		] as const) {
			auth.authStore.status = status;
			auth.authStore.canSignIn = canSignIn;
			const view = show('/play');
			expect(view.queryByRole('button', { name: 'Sign in' })).toBeNull();
			view.unmount();
		}
	});

	it('has one account button, whoever the visitor is', () => {
		const guest = show('/play');
		expect(guest.getByRole('button', { name: 'Account' })).toBeTruthy();
		guest.unmount();
		auth.authStore.status = 'signed-in';
		auth.authStore.nickname = 'RollingDice';
		auth.authStore.initial = 'R';
		const member = show('/play');
		expect(member.getByRole('button', { name: 'Account: RollingDice' })).toBeTruthy();
	});

	it('links from the footer to the licences, the rules and the source code', () => {
		const { container } = show('/play');
		const footer = container.querySelector('footer')!;
		expect(footer.className).not.toContain('hidden');
		const text = (selector: string) =>
			footer.querySelector<HTMLAnchorElement>(selector)?.textContent?.trim();
		expect(text('a[href="/licenses"]')).toBe('Open source licenses');
		expect(text('a[href="/rules"]')).toBe('How to play');
		expect(text('a[href="https://github.com/fortemate/dicechess-play"]')).toBe('Source code');
		expect(text('a[href="https://github.com/fortemate/dicechess-engine"]')).toBe(
			'Dice Chess engine',
		);
	});

	it('points Rules, How to play, Open source licenses, and Fire TV app to fortemate.com on play.fortemate.com', () => {
		seoMock.IS_PLAY_ORIGIN = true;
		const { container, getAllByRole } = show('/play');
		for (const nav of getAllByRole('navigation', { name: 'Main' })) {
			const rulesLink = within(nav).getByRole('link', { name: 'Rules' });
			expect(rulesLink.getAttribute('href')).toBe('https://fortemate.com/rules');
		}
		const footer = container.querySelector('footer')!;
		expect(footer.querySelector('a[href="https://fortemate.com/"]')?.textContent?.trim()).toBe(
			'Fire TV app',
		);
		expect(footer.querySelector('a[href="https://fortemate.com/rules"]')?.textContent?.trim()).toBe(
			'How to play',
		);
		expect(
			footer.querySelector('a[href="https://fortemate.com/licenses"]')?.textContent?.trim(),
		).toBe('Open source licenses');
	});
});

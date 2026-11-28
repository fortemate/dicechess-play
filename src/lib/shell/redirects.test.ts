import { describe, expect, it, vi } from 'vitest';
import { ROUTES } from './destinations';
import { REDIRECTS, landingOf, type OldRoute } from './redirects';

// The route files of the old addresses, found on disk.
const LOADERS = import.meta.glob<{ load: () => void }>('/src/routes/*/+page.ts');
const PAGES = Object.keys(import.meta.glob('/src/routes/**/+page.svelte')).map(
	(file) => file.replace('/src/routes', '').replace(/\/\+page\.svelte$/, '') || '/',
);

const redirect = vi.hoisted(() =>
	vi.fn((status: number, location: string) => {
		throw Object.assign(new Error('redirect'), { status, location });
	}),
);
vi.mock('@sveltejs/kit', () => ({ redirect }));
// The build wraps every `load` for error reporting; under test the wrapper is the function itself.
vi.mock('@sentry/sveltekit', () => ({ wrapLoadWithSentry: <T>(load: T) => load }));

describe('the old addresses', () => {
	it('each land on the place that took over the job', () => {
		expect(REDIRECTS).toEqual({
			'/lobby': '/arena/live',
			'/bots': '/play',
			'/live': '/play?tab=friend',
			'/table': '/arena',
		});
	});

	it.each(Object.keys(REDIRECTS) as OldRoute[])('%s lands on a page that exists', (route) => {
		const path = landingOf(route).split('?')[0];
		expect(PAGES).toContain(path);
		expect(ROUTES[path]).toBeDefined();
		// Never onto another old address.
		expect(path in REDIRECTS).toBe(false);
	});

	it.each(Object.keys(REDIRECTS) as OldRoute[])(
		'%s is still a route, and its load redirects for good',
		async (route) => {
			const file = `/src/routes${route}/+page.ts`;
			expect(Object.keys(LOADERS)).toContain(file);
			expect(PAGES).toContain(route);
			const { load } = await LOADERS[file]();
			redirect.mockClear();
			expect(() => load()).toThrow('redirect');
			expect(redirect).toHaveBeenCalledWith(308, landingOf(route));
		},
	);

	it('are not pages of the shell: they have no destination and no title of their own', () => {
		for (const route of Object.keys(REDIRECTS)) expect(ROUTES[route]).toBeUndefined();
	});

	it('leave the profile of a bot and the board of a live game alone', () => {
		expect(PAGES).toContain('/bots/[team]/[name]');
		expect(PAGES).toContain('/live/[id]');
	});
});

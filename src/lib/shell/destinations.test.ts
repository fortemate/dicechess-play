import { describe, expect, it } from 'vitest';
import { DESTINATIONS, ROUTES, destinationOf, titleOf } from './destinations';
import { REDIRECTS } from './redirects';

// Every page of the application, found on disk, so a route added later cannot be forgotten.
const ROUTE_IDS = Object.keys(import.meta.glob('/src/routes/**/+page.svelte'))
	.map((file) => file.replace('/src/routes', '').replace(/\/\+page\.svelte$/, '') || '/')
	// An old address that only redirects is not a page: it has no title and no destination.
	.filter((route) => !(route in REDIRECTS))
	.sort();

describe('the routes of the application', () => {
	it('are all listed, and nothing is listed that is not a route', () => {
		expect(ROUTE_IDS.length).toBeGreaterThan(15);
		expect(Object.keys(ROUTES).sort()).toEqual(ROUTE_IDS);
	});

	it('each have a title of their own', () => {
		const titles = ROUTE_IDS.map((id) => titleOf(id));
		for (const title of titles) expect(title.trim().length).toBeGreaterThan(3);
		expect(new Set(titles).size).toBe(titles.length);
	});

	it('fall back to the name of the site when the route is not known', () => {
		expect(titleOf(null)).toBe('Dice Chess');
		expect(titleOf('/nowhere')).toBe('Dice Chess');
	});
});

describe('the destination a page belongs to', () => {
	it('is one of the four, in the order of the header', () => {
		expect(DESTINATIONS.map((d) => [d.id, d.path, d.label()])).toEqual([
			['arena', '/arena', 'Arena'],
			['play', '/play', 'Play'],
			['leaderboard', '/leaderboard', 'Leaderboard'],
			['rules', '/rules', 'Rules'],
		]);
	});

	it.each([
		['/arena', 'arena'],
		['/arena/live', 'arena'],

		['/play', 'play'],
		['/practice', 'play'],

		['/live/[id]', 'play'],
		['/leaderboard', 'leaderboard'],
		['/bots/[team]/[name]', 'leaderboard'],
		['/players/[nickname]', 'leaderboard'],
		['/rules', 'rules'],
	])('%s belongs to %s', (route, destination) => {
		expect(destinationOf(route)).toBe(destination);
	});

	it.each([
		'/games',
		'/games/[id]',
		'/replay/[id]',
		'/me',
		'/me/bots',
		'/me/admin/bots',
		'/licenses',
	])('%s belongs to none: it is reached from the account menu or the footer', (route) => {
		expect(destinationOf(route)).toBeNull();
	});

	it('is none for an unknown route', () => {
		expect(destinationOf(null)).toBeNull();
		expect(destinationOf('/nowhere')).toBeNull();
	});
});

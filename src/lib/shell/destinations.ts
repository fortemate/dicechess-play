// The four destinations of the site and which of them a page belongs to (#264). Pure and
// rune-free.
//
// The header and the bottom bar of a phone list the same four: Arena, Play, Leaderboard and
// Rules. A page that is not one of them still belongs to one when it is reached from it: a
// profile is opened from the leaderboard, a game is started from Play. A page of the account
// (My games, Profile, My bots) belongs to none, and then no destination is marked: it is
// reached from the account menu.
//
// Every route of the application is listed below with its answer, by its route id, so a new
// route cannot be added without deciding where it belongs: the test of the layout walks the
// route files and fails on one that is missing here.
import { m } from '../paraglide/messages';

export type Destination = 'arena' | 'play' | 'leaderboard' | 'rules';

export const DESTINATIONS: readonly {
	id: Destination;
	path: '/arena' | '/play' | '/leaderboard' | '/rules';
	label: () => string;
}[] = [
	{ id: 'arena', path: '/arena', label: m.nav_arena },
	{ id: 'play', path: '/play', label: m.nav_play },
	{ id: 'leaderboard', path: '/leaderboard', label: m.nav_leaderboard },
	{ id: 'rules', path: '/rules', label: m.nav_rules },
];

interface RouteInfo {
	/** The destination the page belongs to; null for a page of the account or the footer. */
	destination: Destination | null;
	/** The title of the page when it sets none of its own. A page with more to say (the names
	 * of the players, the nickname of a profile) replaces it. */
	title: () => string;
}

/** Every route by its id. `/` is the product page of the Fire TV app, outside the shell. */
export const ROUTES: Record<string, RouteInfo> = {
	'/': { destination: null, title: m.nav_title_home },
	'/arena': { destination: 'arena', title: m.nav_title_arena },
	'/arena/live': { destination: 'arena', title: m.nav_title_arena_live },
	'/lobby': { destination: 'arena', title: m.nav_title_lobby },
	'/table': { destination: 'arena', title: m.nav_title_table },
	'/showcase-preview': { destination: 'arena', title: m.nav_title_showcase_preview },
	'/play': { destination: 'play', title: m.nav_title_play },
	'/practice': { destination: 'play', title: m.nav_title_practice },
	'/bots': { destination: 'play', title: m.nav_title_bots },
	'/live': { destination: 'play', title: m.nav_title_live },
	'/live/[id]': { destination: 'play', title: m.nav_title_live_game },
	'/leaderboard': { destination: 'leaderboard', title: m.nav_title_leaderboard },
	'/bots/[team]/[name]': { destination: 'leaderboard', title: m.nav_title_bot },
	'/players/[nickname]': { destination: 'leaderboard', title: m.nav_title_player },
	'/rules': { destination: 'rules', title: m.nav_title_rules },
	'/games': { destination: null, title: m.nav_title_games },
	'/games/[id]': { destination: null, title: m.nav_title_game },
	'/replay/[id]': { destination: null, title: m.nav_title_replay },
	'/me': { destination: null, title: m.nav_title_me },
	'/me/bots': { destination: null, title: m.nav_title_my_bots },
	'/me/admin/bots': { destination: null, title: m.nav_title_admin_bots },
	'/licenses': { destination: null, title: m.nav_title_licenses },
	'/ui-preview': { destination: null, title: m.nav_title_ui_preview },
};

/** The destination a page belongs to, by its route id; null when it belongs to none or the
 * route is not known (an error page). */
export function destinationOf(routeId: string | null | undefined): Destination | null {
	return (routeId && ROUTES[routeId]?.destination) || null;
}

/** The title of a page that sets none of its own; the name of the site for an unknown route. */
export function titleOf(routeId: string | null | undefined): string {
	return (routeId && ROUTES[routeId]?.title()) || m.nav_title_site();
}

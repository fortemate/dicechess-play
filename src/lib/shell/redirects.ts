// Old addresses and where each of them lands (#265). Pure and rune-free.
//
// The pages behind these addresses are gone: the lobby, the catalog of bots, the setup of a
// game by link and the showcase table were replaced by Arena and Play. The addresses are in
// bookmarks, in search results and in links people sent each other, so each one still opens
// the place that took over its job.
//
// The redirect happens in the browser, in the `load` of the route, because that is the only
// place every visit passes: the site is a static single-page application whose service worker
// answers a navigation from its cache, so a rule of the web host would be skipped for anyone
// who has opened the site before.
//
// `/practice` is not in the table: its address stays the board of a game against a starter
// bot, and only its empty state, with no game on the board, sends the visitor to Play.
export const REDIRECTS = {
	'/lobby': '/arena/live',
	'/bots': '/play',
	'/live': '/play?tab=friend',
	'/table': '/arena',
} as const;

export type OldRoute = keyof typeof REDIRECTS;

/** Where an old address lands; the query and the fragment of the old address are dropped. */
export function landingOf(route: OldRoute): string {
	return REDIRECTS[route];
}

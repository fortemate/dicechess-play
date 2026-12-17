/**
 * Origin and metadata helpers for the build (#254, #297).
 *
 * All origin-bound metadata (`<link rel="canonical">`, hreflang alternates, `og:url`, `og:image`,
 * `robots.txt`, `sitemap.xml`, and `app.html` default-head tags) derives from `SITE_ORIGIN` and
 * `CANONICAL_ORIGIN`. Both are baked at build time from `VITE_SITE_ORIGIN` and
 * `VITE_CANONICAL_ORIGIN`, defaulting to `https://fortemate.com`.
 *
 * During parallel deployment (#297), the `play.fortemate.com` build sets
 * `VITE_SITE_ORIGIN=https://play.fortemate.com` and `VITE_CANONICAL_ORIGIN=https://fortemate.com`
 * so `rules` and `licenses` keep their canonicals on `fortemate.com` while the site's own
 * `robots.txt`, `sitemap.xml`, and OG tags belong to `play.fortemate.com`.
 */

export const DEFAULT_SITE_ORIGIN = 'https://fortemate.com';
export const DEFAULT_PLAY_ORIGIN = 'https://play.fortemate.com';

const DEFAULT_HEAD_START = '<!-- default-head -->';
const DEFAULT_HEAD_END = '<!-- /default-head -->';

/** Validates an explicit HTTP(S) origin string and strips any path/query/trailing slash. */
export function normalizeSiteOrigin(
	raw: string | undefined,
	fallback: string = DEFAULT_SITE_ORIGIN,
): string {
	const trimmed = raw?.trim();
	if (!trimmed) return fallback;
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		throw new Error(`Invalid site origin "${trimmed}": expected an HTTP(S) URL`);
	}
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		throw new Error(`Invalid site origin "${trimmed}": expected http: or https:`);
	}
	return parsed.origin;
}

/** True when an origin serves the dedicated play host (e.g. `play.fortemate.com`). */
export function isPlayOrigin(origin: string): boolean {
	try {
		return new URL(origin).hostname.startsWith('play.');
	} catch {
		return false;
	}
}

export const SITE_ORIGIN = normalizeSiteOrigin(
	import.meta.env.VITE_SITE_ORIGIN as string | undefined,
	DEFAULT_SITE_ORIGIN,
);

export const CANONICAL_ORIGIN = normalizeSiteOrigin(
	import.meta.env.VITE_CANONICAL_ORIGIN as string | undefined,
	SITE_ORIGIN,
);

export const IS_PLAY_ORIGIN = isPlayOrigin(SITE_ORIGIN);

export function renderRobotsTxt(siteOrigin: string = SITE_ORIGIN): string {
	return `User-agent: *\nAllow: /\n\nSitemap: ${siteOrigin}/sitemap.xml\n`;
}

function sitemapUrls(siteOrigin: string, canonicalOrigin: string): string[] {
	const root = isPlayOrigin(siteOrigin) ? `${siteOrigin}/play` : `${siteOrigin}/`;
	return canonicalOrigin === siteOrigin
		? [root, `${siteOrigin}/rules`, `${siteOrigin}/licenses`]
		: [root];
}

export function renderSitemapXml(
	siteOrigin: string = SITE_ORIGIN,
	canonicalOrigin: string = CANONICAL_ORIGIN,
): string {
	const urls = sitemapUrls(siteOrigin, canonicalOrigin);
	const entries = urls.map((loc) => `\t<url>\n\t\t<loc>${loc}</loc>\n\t</url>`).join('\n');
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
		entries,
		'</urlset>',
		'',
	].join('\n');
}

/**
 * Rewrites `app.html`'s `<!-- default-head -->` block for non-default origins (#297) while
 * keeping marker comments intact for downstream stripping/tests.
 */
export function rewriteDefaultHead(html: string, siteOrigin: string = SITE_ORIGIN): string {
	if (siteOrigin === DEFAULT_SITE_ORIGIN) return html;
	const start = html.indexOf(DEFAULT_HEAD_START);
	if (start === -1) return html;
	const end = html.indexOf(DEFAULT_HEAD_END, start + DEFAULT_HEAD_START.length);
	if (end === -1) return html;

	const indentMatch = /(?:^|\n)([ \t]*)$/.exec(html.slice(0, start));
	const indent = indentMatch?.[1] ?? '';

	if (!isPlayOrigin(siteOrigin)) {
		const updatedBlock = html
			.slice(start, end + DEFAULT_HEAD_END.length)
			.replaceAll(`${DEFAULT_SITE_ORIGIN}/`, `${siteOrigin}/`);
		return html.slice(0, start) + updatedBlock + html.slice(end + DEFAULT_HEAD_END.length);
	}

	const block = [
		DEFAULT_HEAD_START,
		`${indent}<title>Dice Chess — Play</title>`,
		`${indent}<meta`,
		`${indent}\tname="description"`,
		`${indent}\tcontent="Play Dice Chess in your browser against bots or friends — anonymous-first, no sign-up required."`,
		`${indent}/>`,
		`${indent}<meta property="og:type" content="website" />`,
		`${indent}<meta property="og:site_name" content="Dice Chess — Play" />`,
		`${indent}<meta property="og:title" content="Dice Chess — Play" />`,
		`${indent}<meta`,
		`${indent}\tproperty="og:description"`,
		`${indent}\tcontent="Play Dice Chess in your browser against bots or friends — anonymous-first, no sign-up required."`,
		`${indent}/>`,
		`${indent}<meta property="og:url" content="${siteOrigin}/play" />`,
		`${indent}<meta property="og:image" content="${siteOrigin}/social-preview-1200x630.png" />`,
		`${indent}<meta property="og:image:width" content="1200" />`,
		`${indent}<meta property="og:image:height" content="630" />`,
		`${indent}<meta property="og:image:alt" content="Dice Chess — Play" />`,
		`${indent}<meta name="twitter:card" content="summary_large_image" />`,
		`${indent}${DEFAULT_HEAD_END}`,
	].join('\n');

	return html.slice(0, start) + block + html.slice(end + DEFAULT_HEAD_END.length);
}

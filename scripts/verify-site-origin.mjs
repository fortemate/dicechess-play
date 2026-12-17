// Post-build check ensuring canonical links, OG tags, sitemap.xml, and robots.txt match
// VITE_SITE_ORIGIN / VITE_CANONICAL_ORIGIN with no stale references to the default origin (#297).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadEnv } from 'vite';

const DEFAULT_ORIGIN = 'https://fortemate.com';

function normalizeOrigin(raw, fallback) {
	const trimmed = raw?.trim();
	if (!trimmed) return fallback;
	const parsed = new URL(trimmed);
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		throw new Error(`Invalid origin ${trimmed}`);
	}
	return parsed.origin;
}

function fail(message) {
	console.error(`✗ site-origin verification failed: ${message}`);
	process.exit(1);
}

function expectedSitemapLocs(siteOrigin, canonicalOrigin, isPlay) {
	const root = isPlay ? `${siteOrigin}/play` : `${siteOrigin}/`;
	return canonicalOrigin === siteOrigin
		? [root, `${siteOrigin}/rules`, `${siteOrigin}/licenses`]
		: [root];
}

function collectOrigins(text) {
	const origins = new Set();
	for (const match of text.matchAll(/https?:\/\/[^"'<\s]+/g)) {
		try {
			origins.add(new URL(match[0]).origin);
		} catch {
			// Ignore non-URL tokens that happen to match the prefix pattern.
		}
	}
	return origins;
}

const env = loadEnv('production', process.cwd(), 'VITE_');
const siteOrigin = normalizeOrigin(env.VITE_SITE_ORIGIN, DEFAULT_ORIGIN);
const canonicalOrigin = normalizeOrigin(env.VITE_CANONICAL_ORIGIN, siteOrigin);
const isPlay = new URL(siteOrigin).hostname.startsWith('play.');

const readDist = (relPath) => {
	try {
		return readFileSync(join('dist', relPath), 'utf8');
	} catch {
		fail(`missing dist/${relPath} — run \`npm run build\` first`);
	}
};

const robots = readDist('robots.txt');
if (!robots.includes(`Sitemap: ${siteOrigin}/sitemap.xml`)) {
	fail(`dist/robots.txt does not point to ${siteOrigin}/sitemap.xml`);
}

const sitemap = readDist('sitemap.xml');
for (const loc of expectedSitemapLocs(siteOrigin, canonicalOrigin, isPlay)) {
	if (!sitemap.includes(`<loc>${loc}</loc>`)) {
		fail(`dist/sitemap.xml is missing <loc>${loc}</loc>`);
	}
}
if (isPlay && sitemap.includes(`<loc>${siteOrigin}/</loc>`)) {
	fail(`dist/sitemap.xml on a play origin must not list ${siteOrigin}/`);
}

const headers = readDist('_headers');
if (!headers.includes('/play\n  Link: <https://play.fortemate.com/play>; rel="canonical"')) {
	fail('dist/_headers is missing /play canonical Link header');
}

const indexHtml = readDist('index.html');
const expectedIndexOgUrl = isPlay ? `${siteOrigin}/play` : `${siteOrigin}/`;
if (!indexHtml.includes(`<meta property="og:url" content="${expectedIndexOgUrl}" />`)) {
	fail(`dist/index.html og:url mismatch (expected ${expectedIndexOgUrl})`);
}
if (
	!indexHtml.includes(
		`<meta property="og:image" content="${siteOrigin}/social-preview-1200x630.png" />`,
	)
) {
	fail(`dist/index.html og:image mismatch (expected ${siteOrigin}/social-preview-1200x630.png)`);
}

for (const page of ['rules', 'licenses']) {
	const html = readDist(`${page}.html`);
	if (!html.includes(`<link rel="canonical" href="${canonicalOrigin}/${page}"`)) {
		fail(`dist/${page}.html missing canonical ${canonicalOrigin}/${page}`);
	}
	if (!html.includes(`<meta property="og:url" content="${siteOrigin}/${page}"`)) {
		fail(`dist/${page}.html missing og:url ${siteOrigin}/${page}`);
	}
	if (
		!html.includes(`<meta property="og:image" content="${siteOrigin}/social-preview-1200x630.png"`)
	) {
		fail(`dist/${page}.html missing og:image ${siteOrigin}/social-preview-1200x630.png`);
	}
}

if (siteOrigin !== DEFAULT_ORIGIN) {
	if (
		collectOrigins(robots).has(DEFAULT_ORIGIN) ||
		collectOrigins(sitemap).has(DEFAULT_ORIGIN) ||
		collectOrigins(indexHtml).has(DEFAULT_ORIGIN)
	) {
		fail(
			`build for ${siteOrigin} leaked ${DEFAULT_ORIGIN} in robots.txt, sitemap.xml, or index.html`,
		);
	}
	if (canonicalOrigin === siteOrigin) {
		for (const page of ['rules', 'licenses']) {
			if (collectOrigins(readDist(`${page}.html`)).has(DEFAULT_ORIGIN)) {
				fail(`dist/${page}.html leaked ${DEFAULT_ORIGIN} when canonical origin is ${siteOrigin}`);
			}
		}
	}
}

const handoffAuto = env.VITE_HANDOFF_AUTO?.trim() === 'true';
if (handoffAuto) {
	const sw = readDist('sw.js');
	if (
		!sw.includes('unregister') ||
		sw.includes('workbox-precache') ||
		sw.includes('NavigationRoute')
	) {
		fail('dist/sw.js must be the self-retiring service worker when VITE_HANDOFF_AUTO=true');
	}
	if (existsSync(join('dist', 'manifest.webmanifest'))) {
		fail('dist/manifest.webmanifest must not be emitted when VITE_HANDOFF_AUTO=true');
	}
}

console.log(`✓ site-origin verified (site=${siteOrigin}, canonical=${canonicalOrigin})`);

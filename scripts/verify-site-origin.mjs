// Post-build check ensuring canonical links, OG tags, sitemap.xml, and robots.txt match
// VITE_SITE_ORIGIN / VITE_CANONICAL_ORIGIN with no stale references to the default origin (#297).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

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

const siteOrigin = normalizeOrigin(process.env.VITE_SITE_ORIGIN, DEFAULT_ORIGIN);
const canonicalOrigin = normalizeOrigin(process.env.VITE_CANONICAL_ORIGIN, siteOrigin);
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
const expectedLocs = isPlay
	? canonicalOrigin === siteOrigin
		? [`${siteOrigin}/play`, `${siteOrigin}/rules`, `${siteOrigin}/licenses`]
		: [`${siteOrigin}/play`]
	: [`${siteOrigin}/`, `${siteOrigin}/rules`, `${siteOrigin}/licenses`];
for (const loc of expectedLocs) {
	if (!sitemap.includes(`<loc>${loc}</loc>`)) {
		fail(`dist/sitemap.xml is missing <loc>${loc}</loc>`);
	}
}
if (isPlay && sitemap.includes(`<loc>${siteOrigin}/</loc>`)) {
	fail(`dist/sitemap.xml on a play origin must not list ${siteOrigin}/`);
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
		robots.includes(DEFAULT_ORIGIN) ||
		sitemap.includes(DEFAULT_ORIGIN) ||
		indexHtml.includes(DEFAULT_ORIGIN)
	) {
		fail(
			`build for ${siteOrigin} leaked ${DEFAULT_ORIGIN} in robots.txt, sitemap.xml, or index.html`,
		);
	}
	if (canonicalOrigin === siteOrigin) {
		for (const page of ['rules', 'licenses']) {
			if (readDist(`${page}.html`).includes(DEFAULT_ORIGIN)) {
				fail(`dist/${page}.html leaked ${DEFAULT_ORIGIN} when canonical origin is ${siteOrigin}`);
			}
		}
	}
}

console.log(`✓ site-origin verified (site=${siteOrigin}, canonical=${canonicalOrigin})`);

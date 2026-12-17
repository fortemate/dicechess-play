// Post-build verification for `dist-storefront/` ensuring zero game/engine chunks leak to `fortemate.com` (#300).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { loadEnv } from 'vite';

const outDir = path.resolve(process.cwd(), 'dist-storefront');
const DEFAULT_ORIGIN = 'https://fortemate.com';

function fail(message) {
	console.error(`✗ storefront verification failed: ${message}`);
	process.exit(1);
}

function normalizeOrigin(raw, fallback) {
	const trimmed = raw?.trim();
	if (!trimmed) return fallback;
	const parsed = new URL(trimmed);
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		throw new Error(`Invalid origin ${trimmed}`);
	}
	return parsed.origin;
}

function collectJsFiles(dir) {
	const files = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			files.push(...collectJsFiles(fullPath));
		} else if (entry.name.endsWith('.js')) {
			files.push(fullPath);
		}
	}
	return files;
}

function readOut(relPath) {
	const fullPath = path.join(outDir, relPath);
	if (!existsSync(fullPath)) fail(`missing dist-storefront/${relPath}`);
	return readFileSync(fullPath, 'utf8');
}

const env = loadEnv('production', process.cwd(), 'VITE_');
const siteOrigin = normalizeOrigin(env.VITE_SITE_ORIGIN, DEFAULT_ORIGIN);
const canonicalOrigin = normalizeOrigin(env.VITE_CANONICAL_ORIGIN, siteOrigin);

const indexHtml = readOut('index.html');
if (
	!indexHtml.includes('Dice Chess') ||
	!indexHtml.includes(`<meta property="og:url" content="${siteOrigin}/"`)
) {
	fail(`dist-storefront/index.html missing storefront markup or og:url ${siteOrigin}/`);
}
if (indexHtml.includes('idb') || indexHtml.includes('dc-handoff')) {
	fail('dist-storefront/index.html must not preload redirect/idb chunks on the storefront home');
}

for (const page of ['rules', 'licenses']) {
	const html = readOut(`${page}.html`);
	if (!html.includes(`<link rel="canonical" href="${canonicalOrigin}/${page}"`)) {
		fail(`dist-storefront/${page}.html missing canonical ${canonicalOrigin}/${page}`);
	}
	if (!html.includes(`<meta property="og:url" content="${siteOrigin}/${page}"`)) {
		fail(`dist-storefront/${page}.html missing og:url ${siteOrigin}/${page}`);
	}
}

const redirectHtml = readOut('redirect.html');
if (!redirectHtml.includes('name="robots" content="noindex"')) {
	fail('dist-storefront/redirect.html must include noindex metadata');
}

const redirectsLines = readOut('_redirects')
	.split(/\r?\n/)
	.map((line) => line.trim())
	.filter((line) => line.length > 0 && !line.startsWith('#'));
if (redirectsLines.some((line) => line.startsWith('/* '))) {
	fail(
		'dist-storefront/_redirects must not use a root catch-all /* (breaks static storefront assets on Cloudflare Pages)',
	);
}
if (redirectsLines.some((line) => line.includes('.html '))) {
	fail(
		'dist-storefront/_redirects must target extensionless /redirect (Cloudflare Pages 308-strips .html targets)',
	);
}
for (const prefix of [
	'/play',
	'/arena',
	'/games',
	'/live',
	'/leaderboard',
	'/players',
	'/bots',
	'/me',
	'/practice',
	'/replay',
	'/lobby',
	'/table',
]) {
	if (
		!redirectsLines.includes(`${prefix} /redirect 200`) ||
		!redirectsLines.includes(`${prefix}/* /redirect 200`)
	) {
		fail(`dist-storefront/_redirects missing rewrite rules for moved route ${prefix}`);
	}
}

const robots = readOut('robots.txt');
if (!robots.includes(`Sitemap: ${siteOrigin}/sitemap.xml`)) {
	fail(`dist-storefront/robots.txt missing Sitemap for ${siteOrigin}`);
}

const sitemap = readOut('sitemap.xml');
for (const loc of [`${siteOrigin}/`, `${siteOrigin}/rules`, `${siteOrigin}/licenses`]) {
	if (!sitemap.includes(`<loc>${loc}</loc>`)) {
		fail(`dist-storefront/sitemap.xml missing <loc>${loc}</loc>`);
	}
}

const sw = readOut('sw.js');
if (
	!sw.includes('unregister') ||
	sw.includes('workbox-precache') ||
	sw.includes('NavigationRoute')
) {
	fail('dist-storefront/sw.js must be the self-retiring service worker');
}

if (existsSync(path.join(outDir, 'manifest.webmanifest'))) {
	fail('dist-storefront/manifest.webmanifest must not exist');
}
if (existsSync(path.join(outDir, 'sounds'))) {
	fail('dist-storefront/sounds must not exist in lightweight storefront build');
}

for (const requiredAsset of [
	'reddit/terms.html',
	'reddit/privacy.html',
	'tv/hotseat.png',
	'pieces/cburnett/wP.svg',
	'pieces/cburnett/wN.svg',
	'pieces/cburnett/wB.svg',
]) {
	if (!existsSync(path.join(outDir, requiredAsset))) {
		fail(`missing static storefront asset dist-storefront/${requiredAsset}`);
	}
}

const forbiddenSignatures = [
	'getLegalUciMoves',
	'getLegalTurnTree',
	'applyMove',
	'cg-wrap',
	'playWithBotStore',
	'liveGameStore',
];
for (const jsFile of collectJsFiles(outDir)) {
	const content = readFileSync(jsFile, 'utf8');
	for (const sig of forbiddenSignatures) {
		if (content.includes(sig)) {
			fail(`forbidden game/engine signature "${sig}" found in ${path.relative(outDir, jsFile)}`);
		}
	}
}

console.log(
	`✓ storefront bundle verified (${collectJsFiles(outDir).length} JS files, zero game/engine chunks)`,
);

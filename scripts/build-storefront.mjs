// Build the isolated lightweight `fortemate.com` storefront bundle into `dist-storefront/` (#300).
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import { svelte, vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { build } from 'vite';

const repoRoot = process.cwd();
const outDir = path.resolve(repoRoot, 'dist-storefront');
const ssrDir = path.resolve(repoRoot, '.storefront-ssr');

function escapeHtml(text) {
	return text
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;');
}

const APPEARANCE_BOOTSTRAP = `<script>
(function () {
	var stored = null;
	try { stored = localStorage.getItem('dicechess-theme'); } catch {}
	var systemLight = false;
	try { systemLight = window.matchMedia('(prefers-color-scheme: light)').matches; } catch {}
	var legacyDark = ['dracula', 'nord', 'solarized-dark', 'tokyo-night', 'gruvbox'];
	var theme = 'dark';
	if (stored === 'light' || stored === 'dark') {
		theme = stored;
	} else if (!legacyDark.includes(stored) && systemLight) {
		theme = 'light';
	}
	document.documentElement.dataset.theme = theme;
	var meta = document.getElementById('theme-color-meta');
	if (meta) meta.setAttribute('content', theme === 'light' ? '#f6f4ed' : '#17231d');
})();
</script>`;

function collectAssets(manifest, entryKey) {
	const entry = manifest[entryKey];
	if (!entry) throw new Error(`Missing storefront manifest entry: ${entryKey}`);
	const cssFiles = new Set(entry.css ?? []);
	const preloads = new Set();
	const visited = new Set();

	function visit(key) {
		if (visited.has(key)) return;
		visited.add(key);
		const chunk = manifest[key];
		if (!chunk) return;
		for (const file of chunk.css ?? []) cssFiles.add(file);
		for (const imp of chunk.imports ?? []) {
			const target = manifest[imp];
			if (target?.file) preloads.add(target.file);
			visit(imp);
		}
	}

	visit(entryKey);
	if (manifest['style.css']?.file) cssFiles.add(manifest['style.css'].file);

	const cssTags = [...cssFiles]
		.sort()
		.map((file) => `<link rel="stylesheet" href="/${file}" />`)
		.join('\n\t\t');
	const preloadTags = [...preloads]
		.sort()
		.map((file) => `<link rel="modulepreload" href="/${file}" />`)
		.join('\n\t\t');
	const scriptTag = `<script type="module" src="/${entry.file}"></script>`;

	return [cssTags, preloadTags, scriptTag].filter(Boolean).join('\n\t\t');
}

function wrapDocument({ headMeta, assets, body }) {
	return `<!doctype html>
<html lang="en">
	<head>
		<meta charset="UTF-8" />
		<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
		<meta id="theme-color-meta" name="theme-color" content="#17231d" />
		<link rel="icon" href="/favicon.svg" type="image/svg+xml" />
		<link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32" />
		<link rel="icon" href="/favicon-16.png" type="image/png" sizes="16x16" />
		<link rel="apple-touch-icon" href="/apple-touch-icon-180.png" sizes="180x180" />
		${headMeta}
		${APPEARANCE_BOOTSTRAP}
		${assets}
	</head>
	<body>
		<div id="app">${body}</div>
	</body>
</html>
`;
}

// 1. Build lightweight browser bundles + .vite/manifest.json
await build({
	configFile: path.resolve(repoRoot, 'vite.storefront.config.ts'),
	mode: 'production',
});

const manifest = JSON.parse(readFileSync(path.join(outDir, '.vite', 'manifest.json'), 'utf8'));

// 2. Build self-retiring /sw.js as a single IIFE script
await build({
	configFile: false,
	mode: 'production',
	root: repoRoot,
	resolve: { alias: { '#lib': path.join(repoRoot, 'src', 'lib') } },
	build: {
		outDir,
		emptyOutDir: false,
		sourcemap: false,
		lib: {
			entry: path.join(repoRoot, 'src', 'pwa-retire-service-worker.ts'),
			formats: ['iife'],
			name: 'StorefrontRetireSW',
			fileName: () => 'sw.js',
		},
	},
});

// 3. Build & run SSR renderer for /, /rules, and /licenses
rmSync(ssrDir, { recursive: true, force: true });
await build({
	configFile: false,
	mode: 'production',
	root: repoRoot,
	resolve: { alias: { '#lib': path.join(repoRoot, 'src', 'lib') } },
	define: { __PLAY_PWA_VERSION__: '""' },
	plugins: [
		paraglideVitePlugin({
			project: path.join(repoRoot, 'project.inlang'),
			outdir: path.join(repoRoot, 'src', 'lib', 'paraglide'),
			strategy: ['preferredLanguage', 'baseLocale'],
		}),
		svelte({ configFile: false, preprocess: vitePreprocess() }),
		tailwindcss(),
	],
	build: {
		ssr: path.join(repoRoot, 'src', 'storefront', 'ssr.ts'),
		outDir: ssrDir,
		emptyOutDir: true,
		sourcemap: false,
		rollupOptions: {
			output: { entryFileNames: 'ssr.mjs' },
		},
	},
});

const { renderStorefrontPages } = await import(pathToFileURL(path.join(ssrDir, 'ssr.mjs')).href);
const rendered = renderStorefrontPages();
const { siteOrigin, canonicalOrigin, targetOrigin, meta } = rendered;

const homeHead = `<title>${escapeHtml(meta.homeTitle)}</title>
		<meta name="description" content="${escapeHtml(meta.homeDescription)}" />
		<link rel="canonical" href="${siteOrigin}/" />
		<meta property="og:type" content="website" />
		<meta property="og:site_name" content="Dice Chess" />
		<meta property="og:title" content="${escapeHtml(meta.homeTitle)}" />
		<meta property="og:description" content="${escapeHtml(meta.homeDescription)}" />
		<meta property="og:url" content="${siteOrigin}/" />
		<meta property="og:image" content="${siteOrigin}/social-preview-1200x630.png" />
		<meta property="og:image:width" content="1200" />
		<meta property="og:image:height" content="630" />
		<meta property="og:image:alt" content="Dice Chess for Fire TV" />
		<meta name="twitter:card" content="summary_large_image" />
		${rendered.home.head}`;

const rulesHead = `<title>${escapeHtml(meta.rulesTitle)}</title>
		<meta name="description" content="${escapeHtml(meta.rulesDescription)}" />
		<link rel="canonical" href="${canonicalOrigin}/rules" />
		<link rel="alternate" hreflang="en" href="${canonicalOrigin}/rules" />
		<link rel="alternate" hreflang="x-default" href="${canonicalOrigin}/rules" />
		<meta property="og:type" content="article" />
		<meta property="og:site_name" content="Dice Chess — Play" />
		<meta property="og:title" content="${escapeHtml(meta.rulesOgTitle)}" />
		<meta property="og:description" content="${escapeHtml(meta.rulesOgDescription)}" />
		<meta property="og:url" content="${siteOrigin}/rules" />
		<meta property="og:image" content="${siteOrigin}/social-preview-1200x630.png" />
		<meta property="og:image:width" content="1200" />
		<meta property="og:image:height" content="630" />
		<meta property="og:image:alt" content="Fortemate" />
		<meta name="twitter:card" content="summary_large_image" />
		${rendered.rules.head}`;

const licensesTitle = 'Open Source Licenses & Disclosures | Dice Chess Play';
const licensesDesc =
	'Open source license disclosures for the Dice Chess play client, Chessground, the Dice Chess engine, and bundled third-party assets.';
const licensesHead = `<title>${escapeHtml(licensesTitle)}</title>
		<meta name="description" content="${escapeHtml(licensesDesc)}" />
		<link rel="canonical" href="${canonicalOrigin}/licenses" />
		<link rel="alternate" hreflang="en" href="${canonicalOrigin}/licenses" />
		<link rel="alternate" hreflang="x-default" href="${canonicalOrigin}/licenses" />
		<meta property="og:type" content="article" />
		<meta property="og:site_name" content="Dice Chess — Play" />
		<meta property="og:title" content="Open Source Licenses & Disclosures" />
		<meta property="og:description" content="${escapeHtml(licensesDesc)}" />
		<meta property="og:url" content="${siteOrigin}/licenses" />
		<meta property="og:image" content="${siteOrigin}/social-preview-1200x630.png" />
		<meta property="og:image:width" content="1200" />
		<meta property="og:image:height" content="630" />
		<meta property="og:image:alt" content="Fortemate" />
		<meta name="twitter:card" content="summary_large_image" />
		${rendered.licenses.head}`;

const redirectHead = `<title>Redirecting to play.fortemate.com…</title>
		<meta name="robots" content="noindex" />
		<meta name="dc-handoff-target" content="${escapeHtml(targetOrigin)}" />`;

writeFileSync(
	path.join(outDir, 'index.html'),
	wrapDocument({
		headMeta: homeHead,
		assets: collectAssets(manifest, 'src/storefront/home.ts'),
		body: rendered.home.body,
	}),
);
writeFileSync(
	path.join(outDir, 'rules.html'),
	wrapDocument({
		headMeta: rulesHead,
		assets: collectAssets(manifest, 'src/storefront/rules.ts'),
		body: rendered.rules.body,
	}),
);
writeFileSync(
	path.join(outDir, 'licenses.html'),
	wrapDocument({
		headMeta: licensesHead,
		assets: collectAssets(manifest, 'src/storefront/licenses.ts'),
		body: rendered.licenses.body,
	}),
);
writeFileSync(
	path.join(outDir, 'redirect.html'),
	wrapDocument({
		headMeta: redirectHead,
		assets: collectAssets(manifest, 'src/storefront/redirect.ts'),
		body: '<main class="flex min-h-screen items-center justify-center bg-background p-6 text-sm text-content-muted">Redirecting to play.fortemate.com…</main>',
	}),
);

const MOVED_APP_PREFIXES = [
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
];

const redirectRules = [
	'# Redirect moved game and legacy app routes to the hand-off shim.',
	'# Storefront pages (/ /rules /licenses /reddit/*) and static assets are intentionally excluded',
	'# because Cloudflare Pages evaluates _redirects before matching static files.',
	'# Use the extensionless /redirect destination: Cloudflare Pages strips .html via 308 if a',
	'# 200 rewrite targets /redirect.html, losing the original path and query before redirect.ts runs.',
	...MOVED_APP_PREFIXES.map((prefix) => `${prefix} /redirect 200`),
	...MOVED_APP_PREFIXES.map((prefix) => `${prefix}/* /redirect 200`),
	'',
].join('\n');

// 4. Write SEO & Cloudflare Pages routing/headers metadata + required static assets
writeFileSync(path.join(outDir, 'robots.txt'), rendered.robotsTxt);
writeFileSync(path.join(outDir, 'sitemap.xml'), rendered.sitemapXml);
writeFileSync(
	path.join(outDir, '_headers'),
	`/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n\n/sw.js\n  Cache-Control: no-cache\n`,
);
writeFileSync(path.join(outDir, '_redirects'), redirectRules);

const staticRoot = path.join(repoRoot, 'static');
for (const file of [
	'apple-touch-icon-180.png',
	'favicon-16.png',
	'favicon-32.png',
	'favicon.svg',
	'fortemate-mark.svg',
	'social-preview-1200x630.png',
]) {
	cpSync(path.join(staticRoot, file), path.join(outDir, file));
}
cpSync(path.join(staticRoot, 'tv'), path.join(outDir, 'tv'), { recursive: true });
cpSync(path.join(staticRoot, 'reddit'), path.join(outDir, 'reddit'), { recursive: true });
mkdirSync(path.join(outDir, 'pieces', 'cburnett'), { recursive: true });
for (const piece of ['wP.svg', 'wN.svg', 'wB.svg']) {
	cpSync(
		path.join(staticRoot, 'pieces', 'cburnett', piece),
		path.join(outDir, 'pieces', 'cburnett', piece),
	);
}

rmSync(path.join(outDir, '.vite'), { recursive: true, force: true });
rmSync(ssrDir, { recursive: true, force: true });
console.log(`✓ built lightweight storefront into dist-storefront/ (site=${siteOrigin})`);

/** Isolated lightweight build for `fortemate.com` storefront, rules, licenses, and legacy redirect shim (#300). */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import { svelte, vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';

const repoRoot = path.dirname(fileURLToPath(import.meta.url));
const sourceRoot = path.join(repoRoot, 'src');
const outDir = path.join(repoRoot, 'dist-storefront');

const FORBIDDEN_PACKAGES = ['@fortemate/dicechess-engine', '@lichess-org/chessground', '@sentry/'];

const FORBIDDEN_SOURCE_PREFIXES = [
	'src/routes/',
	'src/laboratory/',
	'src/lib/playWithBot/',
	'src/lib/arena/',
	'src/lib/auth/',
	'src/lib/authStore',
	'src/lib/bots/',
	'src/lib/catalog/',
	'src/lib/games/',
	'src/lib/ingest/outbox',
	'src/lib/ingest/ingestClient',
	'src/lib/leaderboard/',
	'src/lib/replay/',
	'src/lib/live/liveGameStore',
	'src/lib/live/liveClient',
	'src/lib/stores/player',
	'src/lib/stores/localGamesStore',
];

const REDIRECT_ONLY_MODULES = [
	'src/lib/localGamesDB',
	'src/lib/handoff/collect',
	'node_modules/idb/',
];

const PAGE_ENTRY_NAMES = new Set(['home', 'rules', 'licenses']);

function normalizePath(id: string): string {
	return id.split('?')[0].replaceAll('\\', '/');
}

function sourcePath(id: string): string | null {
	const normalized = normalizePath(id);
	const marker = `${sourceRoot.replaceAll('\\', '/')}/`;
	const index = normalized.lastIndexOf(marker);
	return index === -1 ? null : `src/${normalized.slice(index + marker.length)}`;
}

function assertAllowedModule(id: string): void {
	const normalized = normalizePath(id);
	for (const pkg of FORBIDDEN_PACKAGES) {
		if (normalized.includes(`node_modules/${pkg}`)) {
			throw new Error(`Storefront bundle must not import package "${pkg}": ${normalized}`);
		}
	}
	const rel = sourcePath(id);
	if (!rel) return;
	for (const prefix of FORBIDDEN_SOURCE_PREFIXES) {
		if (rel.startsWith(prefix)) {
			throw new Error(`Storefront bundle must not import app module "${rel}"`);
		}
	}
}

function collectReachableChunks(
	bundle: Record<string, { type: string; imports?: string[] }>,
	entryFile: string,
	visited: Set<string>,
): void {
	if (visited.has(entryFile)) return;
	visited.add(entryFile);
	const chunk = bundle[entryFile];
	if (!chunk || chunk.type !== 'chunk') return;
	for (const imported of chunk.imports ?? []) {
		collectReachableChunks(bundle, imported, visited);
	}
}

function enforceStorefrontBoundary(): Plugin {
	return {
		name: 'storefront-module-boundary',
		generateBundle(_options, bundle) {
			const pageChunks = new Set<string>();
			for (const [fileName, output] of Object.entries(bundle)) {
				if (output.type !== 'chunk') continue;
				for (const moduleId of Object.keys(output.modules)) {
					assertAllowedModule(moduleId);
				}
				if (output.isEntry && PAGE_ENTRY_NAMES.has(output.name)) {
					collectReachableChunks(bundle, fileName, pageChunks);
				}
			}
			for (const fileName of pageChunks) {
				const output = bundle[fileName];
				if (!output || output.type !== 'chunk') continue;
				for (const moduleId of Object.keys(output.modules)) {
					const normalized = normalizePath(moduleId);
					for (const restricted of REDIRECT_ONLY_MODULES) {
						if (normalized.includes(restricted)) {
							throw new Error(
								`Storefront page chunk "${fileName}" must not import redirect-only module "${restricted}": ${normalized}`,
							);
						}
					}
				}
			}
		},
	};
}

export default defineConfig({
	root: repoRoot,
	publicDir: false,
	resolve: { alias: { '#lib': path.join(sourceRoot, 'lib') } },
	define: { __PLAY_PWA_VERSION__: '""' },
	plugins: [
		paraglideVitePlugin({
			project: path.join(repoRoot, 'project.inlang'),
			outdir: path.join(sourceRoot, 'lib', 'paraglide'),
			strategy: ['preferredLanguage', 'baseLocale'],
		}),
		svelte({ configFile: false, preprocess: vitePreprocess() }),
		tailwindcss(),
		enforceStorefrontBoundary(),
	],
	build: {
		outDir,
		emptyOutDir: true,
		copyPublicDir: false,
		sourcemap: false,
		manifest: true,
		cssCodeSplit: false,
		rollupOptions: {
			input: {
				home: path.join(sourceRoot, 'storefront', 'home.ts'),
				rules: path.join(sourceRoot, 'storefront', 'rules.ts'),
				licenses: path.join(sourceRoot, 'storefront', 'licenses.ts'),
				redirect: path.join(sourceRoot, 'storefront', 'redirect.ts'),
			},
		},
	},
});

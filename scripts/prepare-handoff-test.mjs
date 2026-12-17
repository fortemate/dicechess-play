// Build four static production bundles for dual-origin guest hand-off E2E tests (#298).
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve('.handoff-test');
rmSync(root, { recursive: true, force: true });
mkdirSync(root);

const builds = [
	{
		dir: 'old-auto',
		env: {
			VITE_SITE_ORIGIN: 'http://localhost:4178',
			VITE_CANONICAL_ORIGIN: 'http://localhost:4178',
			VITE_HANDOFF_TARGET_ORIGIN: 'http://play.localhost:4179',
			VITE_HANDOFF_AUTO: 'true',
		},
	},
	{
		dir: 'old-manual',
		env: {
			VITE_SITE_ORIGIN: 'http://localhost:4178',
			VITE_CANONICAL_ORIGIN: 'http://localhost:4178',
			VITE_HANDOFF_TARGET_ORIGIN: 'http://play.localhost:4179',
			VITE_HANDOFF_AUTO: 'false',
		},
	},
	{
		dir: 'old-manual-4180',
		env: {
			VITE_SITE_ORIGIN: 'http://localhost:4180',
			VITE_CANONICAL_ORIGIN: 'http://localhost:4180',
			VITE_HANDOFF_TARGET_ORIGIN: 'http://play.localhost:4179',
			VITE_HANDOFF_AUTO: 'false',
		},
	},
	{
		dir: 'new-play',
		env: {
			VITE_SITE_ORIGIN: 'http://play.localhost:4179',
			VITE_CANONICAL_ORIGIN: 'http://localhost:4178',
			VITE_HANDOFF_SOURCE_ORIGIN: 'http://localhost:4178,http://localhost:4180',
			VITE_HANDOFF_AUTO: 'false',
		},
	},
];

for (const build of builds) {
	console.log(`Building .handoff-test/${build.dir}...`);
	const result = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], {
		stdio: 'inherit',
		env: {
			...process.env,
			VITE_PLAY_API_URL: '',
			SENTRY_AUTH_TOKEN: '',
			VITE_SENTRY_DSN: '',
			...build.env,
		},
	});
	if (result.status !== 0) process.exit(result.status ?? 1);
	cpSync('dist', resolve(root, build.dir), { recursive: true });
}

const verified = spawnSync(process.execPath, ['scripts/verify-bundle.mjs'], { stdio: 'inherit' });
if (verified.status !== 0) process.exit(verified.status ?? 1);

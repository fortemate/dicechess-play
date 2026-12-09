// Build real revisions for the same-origin service-worker upgrade smoke test.
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve('.pwa-test');
const api = process.env.PLAY_PWA_TEST_API_URL ?? '';
if (api && !/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(api)) {
	throw new Error('The PWA browser tests require a loopback API origin');
}
rmSync(root, { recursive: true, force: true });
mkdirSync(root);
if (process.env.PLAY_PWA_LEGACY_DIST) {
	cpSync(process.env.PLAY_PWA_LEGACY_DIST, resolve(root, 'legacy'), { recursive: true });
}
for (const revision of ['a', 'b', 'c']) {
	const result = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], {
		stdio: 'inherit',
		env: { ...process.env, VITE_PLAY_API_URL: api, SENTRY_AUTH_TOKEN: '', VITE_SENTRY_DSN: '' },
	});
	if (result.status !== 0) process.exit(result.status ?? 1);
	const verified = spawnSync(process.execPath, ['scripts/verify-bundle.mjs'], { stdio: 'inherit' });
	if (verified.status !== 0) process.exit(verified.status ?? 1);
	cpSync('dist', resolve(root, revision), { recursive: true });
}

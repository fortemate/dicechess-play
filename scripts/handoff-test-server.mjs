// Multi-origin static server for dual-origin Playwright hand-off tests (#298).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

let oldMode = 'auto';

const MIME = {
	'.js': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.html': 'text/html; charset=utf-8',
	'.png': 'image/png',
	'.svg': 'image/svg+xml',
	'.wasm': 'application/wasm',
	'.webmanifest': 'application/manifest+json; charset=utf-8',
	'.xml': 'application/xml; charset=utf-8',
	'.txt': 'text/plain; charset=utf-8',
};

function startOriginServer(port, getDir, allowModeSwitch = false) {
	const server = createServer(async (req, res) => {
		const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
		const { pathname } = url;

		if (allowModeSwitch && pathname === '/__handoff_test__/mode' && req.method === 'POST') {
			const mode = url.searchParams.get('mode');
			if (mode !== 'auto' && mode !== 'manual') {
				res.writeHead(400).end();
				return;
			}
			oldMode = mode;
			res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
			res.end(JSON.stringify({ mode: oldMode }));
			return;
		}

		const root = resolve('.handoff-test', getDir());
		let file;
		try {
			file = resolve(root, pathname === '/' ? 'index.html' : `.${decodeURIComponent(pathname)}`);
		} catch {
			res.writeHead(400).end();
			return;
		}
		if (file !== root && !file.startsWith(root + sep)) {
			res.writeHead(403).end();
			return;
		}

		let bytes;
		try {
			if (!extname(file)) file += '.html';
			bytes = await readFile(file);
		} catch {
			if (
				req.headers['sec-fetch-mode'] !== 'navigate' &&
				!req.headers.accept?.includes('text/html')
			) {
				res.writeHead(404).end();
				return;
			}
			file = resolve(root, 'index.html');
			bytes = await readFile(file);
		}

		res.writeHead(200, {
			'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
			'Cache-Control': 'no-store',
		});
		res.end(bytes);
	});
	server.listen(port, '127.0.0.1');
	return server;
}

startOriginServer(4178, () => (oldMode === 'manual' ? 'old-manual' : 'old-auto'), true);
startOriginServer(4179, () => 'new-play', false);
startOriginServer(4180, () => 'old-manual-4180', false);

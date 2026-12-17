// Multi-origin static server for dual-origin Playwright hand-off tests (#298).
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

let oldMode = 'auto';

function resolveRedirectTarget(root, pathname) {
	const redirectsPath = resolve(root, '_redirects');
	if (!existsSync(redirectsPath)) return null;
	const lines = readFileSync(redirectsPath, 'utf8').split(/\r?\n/);
	for (const rawLine of lines) {
		const line = rawLine.trim();
		if (!line || line.startsWith('#')) continue;
		const [source, destination, status] = line.split(/\s+/);
		if (!source || !destination || (status && status !== '200')) continue;
		const matches =
			source === '/*' ||
			pathname === source ||
			(source.endsWith('/*') && pathname.startsWith(source.slice(0, -1)));
		if (matches && destination.startsWith('/')) {
			// Cloudflare Pages canonicalizes .html destinations with a 308 strip-extension redirect.
			if (destination.endsWith('.html')) {
				return { redirectLocation: destination.slice(0, -5) || '/' };
			}
			return { file: resolve(root, `.${destination}`) };
		}
	}
	return null;
}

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
			const normalizedPath = decodeURIComponent(pathname);
			// Mirror Cloudflare Pages: evaluate _redirects rules before matching static assets.
			const rewrite = resolveRedirectTarget(root, normalizedPath);
			if (rewrite?.redirectLocation) {
				res.writeHead(308, { Location: rewrite.redirectLocation, 'Cache-Control': 'no-store' });
				res.end();
				return;
			}
			file =
				rewrite?.file ??
				resolve(root, normalizedPath === '/' ? 'index.html' : `.${normalizedPath}`);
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
			file = resolve(root, 'redirect.html');
			if (!existsSync(file)) file = resolve(root, 'index.html');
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

function sendJson(res, status, headers, payload) {
	if (payload === null) {
		res.writeHead(status, { ...headers, 'Content-Length': '0', Connection: 'close' }).end();
		return;
	}
	const body = JSON.stringify(payload);
	res
		.writeHead(status, {
			...headers,
			'Content-Length': String(Buffer.byteLength(body)),
			Connection: 'close',
		})
		.end(body);
}

// Minimal CORS-enabled play-api stub for dual-origin seat-link and live-route tests (#299).
createServer((req, res) => {
	const origin = req.headers.origin;
	const headers = {
		'Content-Type': 'application/json',
		'Cache-Control': 'no-store',
		...(origin
			? {
					'Access-Control-Allow-Origin': origin,
					'Access-Control-Allow-Credentials': 'true',
					'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
					'Access-Control-Allow-Headers': 'Content-Type',
				}
			: {}),
	};

	if (req.method === 'OPTIONS') {
		res.writeHead(204, { ...headers, 'Content-Length': '0', Connection: 'close' }).end();
		return;
	}

	const pathname = new URL(req.url ?? '/', 'http://127.0.0.1:4181').pathname;
	if (pathname === '/auth/me') {
		sendJson(res, 401, headers, null);
		return;
	}
	if (pathname === '/ingest/games') {
		sendJson(res, 503, headers, null);
		return;
	}
	if (pathname === '/health') {
		sendJson(res, 200, headers, { rulesVersion: 'stub' });
		return;
	}
	if (pathname.startsWith('/players/')) {
		const isOpponents = pathname.endsWith('/opponents');
		sendJson(res, 200, headers, isOpponents ? { opponents: [] } : { games: [] });
		return;
	}
	sendJson(res, 404, headers, { error: 'not found' });
}).listen(4181, '127.0.0.1');

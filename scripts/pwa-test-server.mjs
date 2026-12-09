// Serve the published production build for the duration of each test step.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';

let revision = 'a';
let volatile = 0;
const workerRequests = [];
const blocked = new Set();
const types = {
	'.js': 'text/javascript',
	'.css': 'text/css',
	'.json': 'application/json',
	'.html': 'text/html',
	'.png': 'image/png',
	'.svg': 'image/svg+xml',
	'.wasm': 'application/wasm',
	'.webmanifest': 'application/manifest+json',
};
createServer(async (req, res) => {
	const url = new URL(req.url, 'http://localhost');
	const { pathname } = url;
	if (pathname === '/_app/immutable/pwa-test-blocked.js') {
		blocked.add(res);
		res.on('close', () => blocked.delete(res));
		return;
	}
	if (pathname === '/__pwa_test__/blocked') {
		if (req.method === 'POST') {
			for (const pending of blocked) pending.writeHead(204).end();
		}
		res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
		res.end(JSON.stringify(blocked.size));
		return;
	}
	if (pathname === '/__pwa_test__/publish' && req.method === 'POST') {
		const next = url.searchParams.get('revision') ?? 'b';
		if (!['a', 'b', 'c', 'legacy'].includes(next)) {
			res.writeHead(400).end();
			return;
		}
		revision = next;
		if (next === 'a') workerRequests.length = 0;
		res.writeHead(204).end();
		return;
	}
	if (pathname === '/__pwa_test__/volatile') {
		res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
		res.end(JSON.stringify({ value: ++volatile }));
		return;
	}
	if (pathname === '/__pwa_test__/worker-requests') {
		res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
		res.end(JSON.stringify(workerRequests));
		return;
	}
	const root = resolve('.pwa-test', revision);
	let file;
	try {
		file = resolve(root, pathname === '/' ? 'index.html' : '.' + decodeURIComponent(pathname));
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
		// Match the clean URLs used for prerendered pages on Cloudflare Pages.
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
	if (pathname === '/sw.js') {
		workerRequests.push({
			revision,
			sha256: createHash('sha256').update(bytes).digest('hex'),
			status: 200,
			at: new Date().toISOString(),
		});
	}
	res.writeHead(200, {
		'Content-Type': types[extname(file)] ?? 'application/octet-stream',
		'Cache-Control': 'no-store',
		'X-PWA-Test-Revision': revision,
	});
	res.end(bytes);
}).listen(4176, '127.0.0.1');

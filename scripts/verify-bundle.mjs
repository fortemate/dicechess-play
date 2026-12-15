// Post-build smoke test for the BUNDLED engine (issue #185).
//
// Every move on both surfaces goes through `DiceChess.applyMove`; a falsy return is read as
// "illegal move" and the piece snaps back. The engine is a Scala.js artifact, so a bundler or
// minifier that miscompiles it takes the whole site down while every other gate stays green:
// vitest never bundles (it imports the package straight from node_modules) and `vite build`
// itself exits 0 on a miscompile. rolldown 1.1.5 did exactly this — `applyMove` returned
// undefined for every move in the minified output and production shipped unplayable.
//
// So this check runs against `dist/` after the build, not against the source, and asserts the
// one property the site cannot live without: the bundled engine can apply a legal move.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

// Svelte >= 5.60 compiles every component with a side-effect import of
// `svelte/internal/init-operations`, which touches `window`, `document`, `Element`, `Node` and
// `Text` while the module is being evaluated (earlier versions did this lazily on first mount).
// The bundler places the engine in chunks shared with component code, so importing any of them
// in bare Node evaluates the Svelte runtime and throws `ReferenceError: window is not defined`.
// The browser always has these globals; give Node a real DOM before importing the chunks.
const dom = new JSDOM('<!doctype html><html><body></body></html>');
globalThis.window = dom.window;
globalThis.document = dom.window.document;
for (const name of ['Element', 'Node', 'Text']) globalThis[name] = dom.window[name];

const CHUNK_DIR = 'dist/_app/immutable/chunks';
const START_DFEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1 PNB';
const EXPECTED_E2E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e3 0 1';
const EXPECTED_DICE = 'NB';

function fail(message) {
	console.error(`✗ bundled engine check failed: ${message}`);
	process.exit(1);
}

let chunks;
try {
	chunks = readdirSync(CHUNK_DIR).filter((f) => f.endsWith('.js'));
} catch {
	fail(`no ${CHUNK_DIR} — run \`npm run build\` first`);
}

// The chunk name is content-hashed, so find it by content rather than by name.
const candidates = chunks.filter((f) =>
	readFileSync(join(CHUNK_DIR, f), 'utf8').includes('getLegalUciMoves'),
);
if (candidates.length === 0) fail('no chunk contains the engine — did the bundle layout change?');

// A chunk re-exports the engine under a minified alias, so probe every export for the API shape.
let engine = null;
for (const file of candidates) {
	const module = await import(pathToFileURL(join(process.cwd(), CHUNK_DIR, file)).href);
	for (const value of Object.values(module)) {
		if (typeof value?.applyMove === 'function' && typeof value?.getLegalUciMoves === 'function') {
			engine = value;
			break;
		}
	}
	if (engine) break;
}
if (!engine) fail('the engine API is not reachable from any chunk export');

const legal = engine.getLegalUciMoves(START_DFEN) ?? [];
if (!legal.includes('e2e4')) {
	fail(`getLegalUciMoves lost e2e4 from the start position — got ${JSON.stringify(legal)}`);
}

const applied = engine.applyMove(START_DFEN, 'e2', 'e4', undefined);
if (!applied) fail('applyMove returned undefined for e2e4 — the bundler miscompiled the engine');

const fields = applied.trim().split(/\s+/);
const actualPosition = fields.slice(0, 6).join(' ');
const actualDice = fields[6];

if (actualPosition !== EXPECTED_E2E4) {
	fail(`applyMove returned an unexpected position: ${actualPosition} (expected ${EXPECTED_E2E4})`);
}
if (actualDice !== EXPECTED_DICE) {
	fail(`applyMove returned unexpected dice: ${actualDice ?? 'none'} (expected ${EXPECTED_DICE})`);
}

console.log('✓ bundled engine applies a legal move');

// Live play now builds complete turn trees locally (#204). This API is only on the full entry,
// whereas applyMove is also on /rules, so verify the shipped full entry independently.
let turnEngine = null;
for (const file of chunks) {
	if (!readFileSync(join(CHUNK_DIR, file), 'utf8').includes('getLegalTurnTree')) continue;
	const module = await import(pathToFileURL(join(process.cwd(), CHUNK_DIR, file)).href);
	turnEngine = Object.values(module).find((value) => typeof value?.getLegalTurnTree === 'function');
	if (turnEngine) break;
}
if (!turnEngine) fail('the complete-turn engine API is not reachable from any chunk export');
const tree = turnEngine.getLegalTurnTree('8/8/8/2k5/8/1N6/2P5/K7 w - - 0 1 NPP');
if (JSON.stringify(tree?.c2c4) !== '{"b3c5":{}}') {
	fail('getLegalTurnTree lost the roll-rooted king-capture continuation after c2c4');
}
console.log('✓ bundled engine preserves legal turn continuations');

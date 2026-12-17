/**
 * Serialisation, compression, budget packing, validation, and URL fragment helpers for cross-origin
 * guest hand-off (#298).
 */
import type { LocalGameRecord } from '#lib/localGamesDB.js';
import { isValidGuestId } from '#lib/ingest/guestIdentity.js';
import { MAX_PINNED } from '#lib/live/followIntent.js';
import { isAllowedHandoffSource } from './config.js';

export const HANDOFF_HASH_KEY = 'dc-handoff';
export const HANDOFF_VERSION = 1;
export const HANDOFF_TTL_MS = 2 * 60 * 1000;
export const HANDOFF_MAX_FUTURE_SKEW_MS = 60 * 1000;
export const HANDOFF_MAX_TOKEN_CHARS = 48 * 1024;
export const HANDOFF_MAX_DECOMPRESSED_BYTES = 2 * 1024 * 1024;
export const HANDOFF_COMPRESSION_THRESHOLD = 4096;
export const HANDOFF_ONBOARDED_PREFIX = 'dicechess-play-onboarded:';
export const HANDOFF_MAX_ONBOARDED = 20;
export const HANDOFF_MAX_VALUE_CHARS = 8192;

export const HANDOFF_PREF_KEYS = [
	'dicechess-theme',
	'preferredMode',
	'gamesPerPage',
	'archiveOnFinish',
	'autoRollDice',
	'botAlgorithm',
	'playerColorPreference',
	'timeLimit',
	'timeBonus',
	'botLobbyBet',
	'botLobbyMode',
	'soundEnabled',
	'drawOfferPolicy',
	'botChallengeRated',
	'botChallengeTimeControl',
	'botChallengeColor',
	'botStats',
	'dicechess-play-last-bot-game',
] as const;

const ALLOWED_PREF_KEY_SET = new Set<string>(HANDOFF_PREF_KEYS);
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

export interface FriendInviteRecord {
	gameId: string;
	url: string;
}

export interface GuestHandoffSnapshot {
	sourceOrigin: string;
	issuedAt: number;
	guestId: string | null;
	localStorage: Record<string, string>;
	localGames: LocalGameRecord[];
	followIntent: string[];
	friendInvite: FriendInviteRecord | null;
}

export interface GuestHandoffPayload extends GuestHandoffSnapshot {
	v: 1;
	totalLocalGames: number;
	omittedLocalGames: number;
	omittedPendingGames: number;
}

export type DecodeFailureReason =
	'malformed' | 'too-large' | 'unsupported-version' | 'untrusted-origin' | 'expired';

export type DecodeHandoffResult =
	{ ok: true; payload: GuestHandoffPayload } | { ok: false; reason: DecodeFailureReason };

export function isAllowedStorageKey(key: string): boolean {
	return ALLOWED_PREF_KEY_SET.has(key) || key.startsWith(HANDOFF_ONBOARDED_PREFIX);
}

/** Retargets `url` from `sourceOrigin` to `targetOrigin` when its parsed origin matches exactly. */
export function retargetInviteUrl(
	rawUrl: string,
	sourceOrigin: string,
	targetOrigin: string,
): string | null {
	try {
		const parsed = new URL(rawUrl);
		const expectedSource = new URL(sourceOrigin).origin;
		const normalizedTarget = new URL(targetOrigin).origin;
		if (parsed.origin !== expectedSource && parsed.origin !== normalizedTarget) return null;
		return `${normalizedTarget}${parsed.pathname}${parsed.search}${parsed.hash}`;
	} catch {
		return null;
	}
}

export function prioritizeLocalGames(games: readonly LocalGameRecord[]): LocalGameRecord[] {
	const pending = games
		.filter((game) => game.sync_status === 'pending')
		.sort((a, b) => b.start_time.localeCompare(a.start_time));
	const rest = games
		.filter((game) => game.sync_status !== 'pending')
		.sort((a, b) => b.start_time.localeCompare(a.start_time));
	return [...pending, ...rest];
}

function toBase64Url(bytes: Uint8Array): string {
	let binary = '';
	const chunkSize = 0x8000;
	for (let i = 0; i < bytes.length; i += chunkSize) {
		binary += String.fromCodePoint(...bytes.subarray(i, i + chunkSize));
	}
	return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function fromBase64Url(encoded: string): Uint8Array | null {
	if (!encoded || !/^[A-Za-z0-9_-]+$/.test(encoded)) return null;
	const pad = '='.repeat((4 - (encoded.length % 4)) % 4);
	const base64 = encoded.replaceAll('-', '+').replaceAll('_', '/') + pad;
	try {
		const binary = atob(base64);
		const out = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i++) {
			out[i] = binary.codePointAt(i) ?? 0;
		}
		return out;
	} catch {
		return null;
	}
}

async function runStream(
	bytes: Uint8Array,
	stream: CompressionStream | DecompressionStream,
	maxOutputBytes: number,
): Promise<{ ok: true; data: Uint8Array } | { ok: false; reason: 'too-large' | 'malformed' }> {
	const writer = stream.writable.getWriter();
	const reader = stream.readable.getReader();
	const writeDone = writer
		.write(new Uint8Array(bytes))
		.then(() => writer.close())
		.catch(() => {});
	const chunks: Uint8Array[] = [];
	let total = 0;

	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			total += value.byteLength;
			if (total > maxOutputBytes) {
				await reader.cancel().catch(() => {});
				await writeDone;
				return { ok: false, reason: 'too-large' };
			}
			chunks.push(value);
		}
		await writeDone;
	} catch {
		await reader.cancel().catch(() => {});
		await writeDone;
		return { ok: false, reason: 'malformed' };
	}

	const combined = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		combined.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return { ok: true, data: combined };
}

async function encodePayloadBytes(rawBytes: Uint8Array): Promise<string> {
	if (
		rawBytes.byteLength <= HANDOFF_COMPRESSION_THRESHOLD ||
		typeof CompressionStream !== 'function'
	) {
		return `v1u.${toBase64Url(rawBytes)}`;
	}
	const compressed = await runStream(
		rawBytes,
		new CompressionStream('deflate-raw'),
		rawBytes.byteLength + 1024,
	);
	const plainToken = `v1u.${toBase64Url(rawBytes)}`;
	if (compressed.ok) {
		const compressedToken = `v1z.${toBase64Url(compressed.data)}`;
		return compressedToken.length <= plainToken.length ? compressedToken : plainToken;
	}
	return plainToken;
}

export async function encodeHandoffPayload(payload: GuestHandoffPayload): Promise<string> {
	const rawBytes = textEncoder.encode(JSON.stringify(payload));
	return encodePayloadBytes(rawBytes);
}

async function encodeWithinBudget(
	payload: GuestHandoffPayload,
	maxChars: number,
	maxDecompressedBytes: number,
): Promise<string | null> {
	const rawBytes = textEncoder.encode(JSON.stringify(payload));
	if (rawBytes.byteLength > maxDecompressedBytes) return null;
	const token = await encodePayloadBytes(rawBytes);
	return token.length <= maxChars ? token : null;
}

function makePayload(
	snapshot: GuestHandoffSnapshot,
	orderedGames: readonly LocalGameRecord[],
	includedCount: number,
): GuestHandoffPayload {
	const totalLocalGames = orderedGames.length;
	const carried = orderedGames.slice(0, includedCount);
	const omitted = orderedGames.slice(includedCount);
	const omittedPendingGames = omitted.filter((g) => g.sync_status === 'pending').length;
	return {
		...snapshot,
		v: HANDOFF_VERSION,
		localGames: carried,
		totalLocalGames,
		omittedLocalGames: omitted.length,
		omittedPendingGames,
	};
}

/** Packs a snapshot within both `maxChars` and `maxDecompressedBytes`, dropping oldest synced games first. */
export async function packHandoffPayload(
	snapshot: GuestHandoffSnapshot,
	maxChars: number = HANDOFF_MAX_TOKEN_CHARS,
	maxDecompressedBytes: number = HANDOFF_MAX_DECOMPRESSED_BYTES,
): Promise<{ token: string; payload: GuestHandoffPayload }> {
	const ordered = prioritizeLocalGames(snapshot.localGames);
	const fullPayload = makePayload(snapshot, ordered, ordered.length);
	const fullToken = await encodeWithinBudget(fullPayload, maxChars, maxDecompressedBytes);
	if (fullToken) {
		return { token: fullToken, payload: fullPayload };
	}

	let low = 0;
	let high = ordered.length;
	let bestToken = '';
	let bestPayload = makePayload(snapshot, ordered, 0);

	while (low <= high) {
		const mid = Math.floor((low + high) / 2);
		const candidatePayload = makePayload(snapshot, ordered, mid);
		const candidateToken = await encodeWithinBudget(
			candidatePayload,
			maxChars,
			maxDecompressedBytes,
		);
		if (candidateToken) {
			bestToken = candidateToken;
			bestPayload = candidatePayload;
			low = mid + 1;
		} else {
			high = mid - 1;
		}
	}

	if (bestToken) {
		return { token: bestToken, payload: bestPayload };
	}

	// Fallback if non-game fields themselves exceed maxChars: carry identity + essential theme only.
	const minimalPayload = makePayload(
		{
			sourceOrigin: snapshot.sourceOrigin,
			issuedAt: snapshot.issuedAt,
			guestId: snapshot.guestId,
			localStorage:
				typeof snapshot.localStorage['dicechess-theme'] === 'string'
					? { 'dicechess-theme': snapshot.localStorage['dicechess-theme'] }
					: {},
			localGames: [],
			followIntent: [],
			friendInvite: null,
		},
		ordered,
		0,
	);
	return {
		token: await encodeHandoffPayload(minimalPayload),
		payload: minimalPayload,
	};
}

function sanitizeLocalStorageMap(raw: unknown): Record<string, string> | null {
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
	const clean: Record<string, string> = {};
	let onboardedCount = 0;
	for (const [key, value] of Object.entries(raw)) {
		if (!isAllowedStorageKey(key)) continue;
		if (typeof value !== 'string' || value.length > HANDOFF_MAX_VALUE_CHARS) continue;
		if (key.startsWith(HANDOFF_ONBOARDED_PREFIX)) {
			if (onboardedCount >= HANDOFF_MAX_ONBOARDED) continue;
			onboardedCount++;
		}
		clean[key] = value;
	}
	return clean;
}

function isTurnMoveLike(value: unknown): boolean {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
	const move = value as Record<string, unknown>;
	return (
		typeof move.uci === 'string' &&
		typeof move.piece === 'string' &&
		typeof move.is_capture === 'boolean'
	);
}

function isTurnHistoryEntryLike(value: unknown): boolean {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
	const turn = value as Record<string, unknown>;
	return (
		typeof turn.turn_number === 'number' &&
		Number.isFinite(turn.turn_number) &&
		(turn.active_color === 'WHITE' || turn.active_color === 'BLACK') &&
		typeof turn.start_dfen === 'string' &&
		typeof turn.end_dfen === 'string' &&
		Array.isArray(turn.moves) &&
		turn.moves.every(isTurnMoveLike)
	);
}

function isLocalGameRecordLike(value: unknown): value is LocalGameRecord {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
	const record = value as Record<string, unknown>;
	return (
		typeof record.id === 'string' &&
		record.id.length > 0 &&
		typeof record.bot_id === 'string' &&
		(record.player_color === 'WHITE' || record.player_color === 'BLACK') &&
		typeof record.result === 'number' &&
		Number.isFinite(record.result) &&
		typeof record.start_time === 'string' &&
		(record.sync_status === 'pending' ||
			record.sync_status === 'synced' ||
			record.sync_status === 'quarantined') &&
		Array.isArray(record.moves_history) &&
		record.moves_history.every(isTurnHistoryEntryLike)
	);
}

function sanitizeFriendInvite(raw: unknown): FriendInviteRecord | null {
	if (raw === null || raw === undefined) return null;
	if (typeof raw !== 'object' || Array.isArray(raw)) return null;
	const record = raw as Record<string, unknown>;
	if (typeof record.gameId !== 'string' || typeof record.url !== 'string') return null;
	try {
		const parsed = new URL(record.url);
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
	} catch {
		return null;
	}
	return { gameId: record.gameId, url: record.url };
}

function parseSourceOriginField(raw: unknown): string | null {
	if (typeof raw !== 'string') return null;
	try {
		const parsed = new URL(raw);
		return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.origin : null;
	} catch {
		return null;
	}
}

function validateTimingField(
	raw: unknown,
	now: number,
): { ok: true; issuedAt: number } | { ok: false; reason: 'malformed' | 'expired' } {
	if (typeof raw !== 'number' || !Number.isFinite(raw)) {
		return { ok: false, reason: 'malformed' };
	}
	if (now - raw > HANDOFF_TTL_MS || raw - now > HANDOFF_MAX_FUTURE_SKEW_MS) {
		return { ok: false, reason: 'expired' };
	}
	return { ok: true, issuedAt: raw };
}

function validateGuestIdField(raw: unknown): { ok: true; guestId: string | null } | { ok: false } {
	if (raw === null || raw === undefined) return { ok: true, guestId: null };
	if (typeof raw !== 'string' || !isValidGuestId(raw)) return { ok: false };
	return { ok: true, guestId: raw };
}

function parseIntField(raw: unknown, min: number, fallback: number): number {
	return typeof raw === 'number' && Number.isInteger(raw) ? Math.max(min, raw) : fallback;
}

function validateDecodedObject(
	raw: unknown,
	allowedSourceOrigins: readonly string[],
	now: number,
): DecodeHandoffResult {
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
		return { ok: false, reason: 'malformed' };
	}
	const obj = raw as Record<string, unknown>;
	if (obj.v !== HANDOFF_VERSION) return { ok: false, reason: 'unsupported-version' };

	const normalizedSource = parseSourceOriginField(obj.sourceOrigin);
	if (!normalizedSource) return { ok: false, reason: 'malformed' };
	if (!isAllowedHandoffSource(normalizedSource, allowedSourceOrigins)) {
		return { ok: false, reason: 'untrusted-origin' };
	}

	const timing = validateTimingField(obj.issuedAt, now);
	if (!timing.ok) return timing;

	const guest = validateGuestIdField(obj.guestId);
	if (!guest.ok) return { ok: false, reason: 'malformed' };

	const localStorageMap = sanitizeLocalStorageMap(obj.localStorage);
	if (!localStorageMap || !Array.isArray(obj.localGames)) {
		return { ok: false, reason: 'malformed' };
	}
	const localGames = obj.localGames.filter(isLocalGameRecordLike);
	const followIntent = Array.isArray(obj.followIntent)
		? obj.followIntent
				.filter((id): id is string => typeof id === 'string' && id.length > 0)
				.slice(0, MAX_PINNED)
		: [];
	const totalLocalGames = parseIntField(obj.totalLocalGames, localGames.length, localGames.length);

	return {
		ok: true,
		payload: {
			v: HANDOFF_VERSION,
			sourceOrigin: normalizedSource,
			issuedAt: timing.issuedAt,
			guestId: guest.guestId,
			localStorage: localStorageMap,
			localGames,
			followIntent,
			friendInvite: sanitizeFriendInvite(obj.friendInvite),
			totalLocalGames,
			omittedLocalGames: parseIntField(
				obj.omittedLocalGames,
				0,
				Math.max(0, totalLocalGames - localGames.length),
			),
			omittedPendingGames: parseIntField(obj.omittedPendingGames, 0, 0),
		},
	};
}

export async function decodeHandoffPayload(
	token: string,
	options: {
		allowedSourceOrigins: readonly string[];
		now?: number;
		maxTokenChars?: number;
		maxDecompressedBytes?: number;
	},
): Promise<DecodeHandoffResult> {
	const maxTokenChars = options.maxTokenChars ?? HANDOFF_MAX_TOKEN_CHARS;
	const maxDecompressedBytes = options.maxDecompressedBytes ?? HANDOFF_MAX_DECOMPRESSED_BYTES;
	if (!token || token.length > maxTokenChars) {
		return { ok: false, reason: 'too-large' };
	}

	let jsonBytes: Uint8Array;
	if (token.startsWith('v1u.')) {
		const decoded = fromBase64Url(token.slice(4));
		if (!decoded) return { ok: false, reason: 'malformed' };
		if (decoded.byteLength > maxDecompressedBytes) return { ok: false, reason: 'too-large' };
		jsonBytes = decoded;
	} else if (token.startsWith('v1z.')) {
		if (typeof DecompressionStream !== 'function') return { ok: false, reason: 'malformed' };
		const decoded = fromBase64Url(token.slice(4));
		if (!decoded) return { ok: false, reason: 'malformed' };
		const inflated = await runStream(
			decoded,
			new DecompressionStream('deflate-raw'),
			maxDecompressedBytes,
		);
		if (!inflated.ok) return inflated;
		jsonBytes = inflated.data;
	} else {
		return { ok: false, reason: 'malformed' };
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(textDecoder.decode(jsonBytes));
	} catch {
		return { ok: false, reason: 'malformed' };
	}

	return validateDecodedObject(parsed, options.allowedSourceOrigins, options.now ?? Date.now());
}

/** Splits any `#dc-handoff=<token>` parameter out of `hash` while preserving unrelated fragment parts. */
export function stripHandoffFromHash(hash: string): { token: string | null; cleanHash: string } {
	if (!hash || hash === '#') return { token: null, cleanHash: '' };
	const raw = hash.startsWith('#') ? hash.slice(1) : hash;
	const parts = raw.split('&');
	const prefix = `${HANDOFF_HASH_KEY}=`;
	let token: string | null = null;
	const kept: string[] = [];

	for (const part of parts) {
		if (!part) continue;
		if (part.startsWith(prefix)) {
			token ??= part.slice(prefix.length);
		} else {
			kept.push(part);
		}
	}

	return {
		token: token || null,
		cleanHash: kept.length > 0 ? `#${kept.join('&')}` : '',
	};
}

/** Builds a target-origin URL preserving path, query string, and any pre-existing hash fragment. */
export function buildHandoffUrl(
	targetOrigin: string,
	currentUrl: URL | string,
	token: string,
	pathOverride?: string,
): string {
	const origin = new URL(targetOrigin).origin;
	const parsedCurrent = typeof currentUrl === 'string' ? new URL(currentUrl) : currentUrl;
	const pathname = pathOverride ?? parsedCurrent.pathname;
	const search = pathOverride ? '' : parsedCurrent.search;
	const { cleanHash } = stripHandoffFromHash(parsedCurrent.hash);
	const rawExisting = cleanHash.startsWith('#') ? cleanHash.slice(1) : '';
	const fragment = rawExisting
		? `#${rawExisting}&${HANDOFF_HASH_KEY}=${token}`
		: `#${HANDOFF_HASH_KEY}=${token}`;
	return `${origin}${pathname}${search}${fragment}`;
}

/**
 * Builds a clean target-origin URL with no `#dc-handoff=` token when the visitor has no local
 * state to carry over, preserving path, query params, and any pre-existing hash fragment (#299).
 */
export function buildDirectTargetUrl(
	targetOrigin: string,
	currentUrl: URL | string,
	pathOverride?: string,
): string {
	const origin = new URL(targetOrigin).origin;
	const parsedCurrent = typeof currentUrl === 'string' ? new URL(currentUrl) : currentUrl;
	const pathname = pathOverride ?? parsedCurrent.pathname;
	const search = pathOverride ? '' : parsedCurrent.search;
	const { cleanHash } = stripHandoffFromHash(parsedCurrent.hash);
	return `${origin}${pathname}${search}${cleanHash}`;
}

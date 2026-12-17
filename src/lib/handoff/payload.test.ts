import { describe, expect, it } from 'vitest';
import type { LocalGameRecord } from '#lib/localGamesDB.js';
import {
	buildDirectTargetUrl,
	buildHandoffUrl,
	decodeHandoffPayload,
	encodeHandoffPayload,
	HANDOFF_MAX_DECOMPRESSED_BYTES,
	HANDOFF_TTL_MS,
	packHandoffPayload,
	prioritizeLocalGames,
	retargetInviteUrl,
	stripHandoffFromHash,
	type GuestHandoffSnapshot,
} from './payload';

const ALLOWED = ['https://fortemate.com', 'http://localhost:4178'];
const NOW = 1_797_500_000_000;
const GUEST = 'guest:019c8e2a-7b30-7000-8000-000000000001';

function sampleGame(
	id: string,
	syncStatus: 'pending' | 'synced' | 'quarantined',
	startTime: string,
	moves = 2,
): LocalGameRecord {
	return {
		id,
		bot_id: 'bot:greedy',
		player_color: 'WHITE',
		result: 1,
		start_time: startTime,
		sync_status: syncStatus,
		moves_history: Array.from({ length: moves }, (_, idx) => ({
			turn_number: idx + 1,
			active_color: 'WHITE' as const,
			start_dfen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1 1,2,3',
			moves: [{ uci: 'e2e4', piece: 'P', is_capture: false }],
			end_dfen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1 4,5,6',
		})),
	};
}

function sampleSnapshot(games: LocalGameRecord[] = []): GuestHandoffSnapshot {
	return {
		sourceOrigin: 'https://fortemate.com',
		issuedAt: NOW,
		guestId: GUEST,
		localStorage: {
			'dicechess-theme': 'light',
			botAlgorithm: 'thinkle',
			botChallengeRated: 'true',
			unknownKeyShouldDrop: 'ignore',
		},
		localGames: games,
		followIntent: ['game-99'],
		friendInvite: {
			gameId: 'game-77',
			url: 'https://fortemate.com/live/game-77?seat=secret&as=white',
		},
	};
}

describe('handoff payload', () => {
	it('prioritizes pending outbox games ahead of synced games, newest-first', () => {
		const games = [
			sampleGame('synced-old', 'synced', '2026-12-01T10:00:00Z'),
			sampleGame('pending-old', 'pending', '2026-12-02T10:00:00Z'),
			sampleGame('synced-new', 'synced', '2026-12-05T10:00:00Z'),
			sampleGame('pending-new', 'pending', '2026-12-06T10:00:00Z'),
		];
		expect(prioritizeLocalGames(games).map((g) => g.id)).toEqual([
			'pending-new',
			'pending-old',
			'synced-new',
			'synced-old',
		]);
	});

	it('round-trips small (uncompressed) and large (deflate-raw) payloads while filtering disallowed keys', async () => {
		const small = await packHandoffPayload(
			sampleSnapshot([sampleGame('g1', 'pending', '2026-12-10T10:00:00Z')]),
		);
		expect(small.token.startsWith('v1u.')).toBe(true);

		const decodedSmall = await decodeHandoffPayload(small.token, {
			allowedSourceOrigins: ALLOWED,
			now: NOW + 1_000,
		});
		expect(decodedSmall.ok).toBe(true);
		if (decodedSmall.ok) {
			expect(decodedSmall.payload.guestId).toBe(GUEST);
			expect(decodedSmall.payload.localStorage['dicechess-theme']).toBe('light');
			expect(decodedSmall.payload.localStorage.unknownKeyShouldDrop).toBeUndefined();
			expect(decodedSmall.payload.localGames).toHaveLength(1);
			expect(decodedSmall.payload.omittedLocalGames).toBe(0);
		}

		const largeGames = Array.from({ length: 12 }, (_, idx) =>
			sampleGame(`g-${idx}`, 'synced', `2026-12-10T10:0${idx % 10}:00Z`, 15),
		);
		const large = await packHandoffPayload(sampleSnapshot(largeGames));
		expect(large.token.startsWith('v1z.')).toBe(true);

		const decodedLarge = await decodeHandoffPayload(large.token, {
			allowedSourceOrigins: ALLOWED,
			now: NOW + 1_000,
		});
		expect(decodedLarge.ok).toBe(true);
		if (decodedLarge.ok) {
			expect(decodedLarge.payload.localGames).toHaveLength(12);
		}
	});

	it('trims oldest synced games when exceeding budget and records exact omission counts', async () => {
		const games = [
			sampleGame('synced-1', 'synced', '2026-12-01T10:00:00Z', 40),
			sampleGame('synced-2', 'synced', '2026-12-02T10:00:00Z', 40),
			sampleGame('pending-1', 'pending', '2026-12-03T10:00:00Z', 20),
		];
		const oneOnly = await packHandoffPayload(sampleSnapshot([games[2]]));
		const full = await packHandoffPayload(sampleSnapshot(games));
		const tightBudget =
			oneOnly.token.length + Math.floor((full.token.length - oneOnly.token.length) / 2);
		const packed = await packHandoffPayload(sampleSnapshot(games), tightBudget);

		expect(packed.token.length).toBeLessThanOrEqual(tightBudget);
		expect(packed.payload.totalLocalGames).toBe(3);
		expect(packed.payload.omittedLocalGames).toBeGreaterThan(0);
		expect(packed.payload.omittedPendingGames).toBe(0);
		expect(packed.payload.localGames[0]?.id).toBe('pending-1');
	});

	it('enforces the decompressed JSON byte limit even when the compressed token fits maxChars', async () => {
		const games = Array.from({ length: 12 }, (_, idx) =>
			sampleGame(
				`cmp-${idx}`,
				idx === 0 ? 'pending' : 'synced',
				`2026-12-0${(idx % 9) + 1}T10:00:00Z`,
				30,
			),
		);
		const packed = await packHandoffPayload(sampleSnapshot(games), 48 * 1024, 10_000);
		expect(packed.payload.omittedLocalGames).toBeGreaterThan(0);
		expect(packed.payload.localGames[0]?.id).toBe('cmp-0');

		const decoded = await decodeHandoffPayload(packed.token, {
			allowedSourceOrigins: ALLOWED,
			now: NOW + 1_000,
			maxDecompressedBytes: 10_000,
		});
		expect(decoded.ok).toBe(true);
	});

	it('drops game records with malformed null turns instead of crashing the outbox mapper', async () => {
		const valid = sampleGame('valid-1', 'pending', '2026-12-10T10:00:00Z');
		const corrupt = {
			...sampleGame('corrupt-1', 'pending', '2026-12-10T11:00:00Z'),
			moves_history: [null],
		};
		const packed = await packHandoffPayload(sampleSnapshot([valid, corrupt as never]));
		const decoded = await decodeHandoffPayload(packed.token, {
			allowedSourceOrigins: ALLOWED,
			now: NOW + 1_000,
		});
		expect(decoded.ok).toBe(true);
		if (decoded.ok) {
			expect(decoded.payload.localGames.map((g) => g.id)).toEqual(['valid-1']);
		}
	});

	it('rejects expired tokens, untrusted origins, and oversized decompressed payloads', async () => {
		const { token } = await packHandoffPayload(sampleSnapshot());

		const expired = await decodeHandoffPayload(token, {
			allowedSourceOrigins: ALLOWED,
			now: NOW + HANDOFF_TTL_MS + 1,
		});
		expect(expired).toEqual({ ok: false, reason: 'expired' });

		const wrongOrigin = await decodeHandoffPayload(token, {
			allowedSourceOrigins: ['https://play.fortemate.com'],
			now: NOW,
		});
		expect(wrongOrigin).toEqual({ ok: false, reason: 'untrusted-origin' });

		const hugePayload = {
			...(await packHandoffPayload(sampleSnapshot())).payload,
			guestId: GUEST,
		};
		const encoded = await encodeHandoffPayload(hugePayload);
		const tooLarge = await decodeHandoffPayload(encoded, {
			allowedSourceOrigins: ALLOWED,
			now: NOW,
			maxDecompressedBytes: 10,
		});
		expect(tooLarge).toEqual({ ok: false, reason: 'too-large' });
		expect(HANDOFF_MAX_DECOMPRESSED_BYTES).toBe(2 * 1024 * 1024);
	});

	it('preserves path, query params, and unrelated hash across buildHandoffUrl and stripHandoffFromHash', () => {
		const url = buildHandoffUrl(
			'https://play.fortemate.com',
			new URL('https://fortemate.com/live/game-1?seat=s1&as=black#section'),
			'v1u.TOKEN',
		);
		expect(url).toBe(
			'https://play.fortemate.com/live/game-1?seat=s1&as=black#section&dc-handoff=v1u.TOKEN',
		);

		const parsed = new URL(url);
		expect(parsed.search).toBe('?seat=s1&as=black');
		expect(stripHandoffFromHash(parsed.hash)).toEqual({
			token: 'v1u.TOKEN',
			cleanHash: '#section',
		});
	});

	it('builds clean target URLs without empty hand-off fragments via buildDirectTargetUrl', () => {
		expect(
			buildDirectTargetUrl(
				'https://play.fortemate.com',
				'https://fortemate.com/live/game-1?seat=s1&as=black#section&dc-handoff=stale',
			),
		).toBe('https://play.fortemate.com/live/game-1?seat=s1&as=black#section');

		expect(
			buildDirectTargetUrl(
				'https://play.fortemate.com',
				'https://fortemate.com/?app=pwa#top',
				'/play',
			),
		).toBe('https://play.fortemate.com/play#top');
	});

	it('retargets friend invite URLs only when origin matches sourceOrigin or targetOrigin', () => {
		expect(
			retargetInviteUrl(
				'https://fortemate.com/live/g1?seat=tok&as=white',
				'https://fortemate.com',
				'https://play.fortemate.com',
			),
		).toBe('https://play.fortemate.com/live/g1?seat=tok&as=white');

		expect(
			retargetInviteUrl(
				'https://evil.example/live/g1?seat=tok',
				'https://fortemate.com',
				'https://play.fortemate.com',
			),
		).toBeNull();
	});
});

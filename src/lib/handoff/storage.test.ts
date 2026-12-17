import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getAllLocalGames, getDB, saveLocalGame, type LocalGameRecord } from '#lib/localGamesDB.js';
import { getGuestId, peekGuestId, setGuestId } from '#lib/ingest/guestIdentity.js';
import { FOLLOW_INTENT_KEY } from '#lib/live/followIntent.js';
import { FRIEND_INVITE_STORAGE_KEY } from '#lib/live/friendInvite.js';
import { botStatsStore } from '#lib/botStatsStore.svelte.js';
import * as ingestClient from '#lib/ingest/ingestClient.js';
import * as liveApi from '#lib/live/liveApi.js';
import * as outbox from '#lib/ingest/outbox.js';
import { HANDOFF_VERSION, type GuestHandoffPayload } from './payload';
import {
	applyGuestHandoff,
	classifyHandoff,
	collectGuestSnapshot,
	inspectTargetState,
} from './storage';

const ALLOWED = ['https://fortemate.com'];
const GUEST_A = 'guest:019c8e2a-7b30-7000-8000-00000000000a';
const GUEST_B = 'guest:019c8e2a-7b30-7000-8000-00000000000b';

function makeGame(id: string, syncStatus: 'pending' | 'synced', result = 1): LocalGameRecord {
	return {
		id,
		bot_id: 'bot:greedy',
		player_color: 'WHITE',
		result,
		start_time: '2026-12-16T12:00:00Z',
		sync_status: syncStatus,
		moves_history: [],
	};
}

function incomingPayload(overrides: Partial<GuestHandoffPayload> = {}): GuestHandoffPayload {
	return {
		v: HANDOFF_VERSION,
		sourceOrigin: 'https://fortemate.com',
		issuedAt: Date.now(),
		guestId: GUEST_A,
		localStorage: { 'dicechess-theme': 'light', botAlgorithm: 'thinkle' },
		localGames: [makeGame('game-a1', 'synced'), makeGame('game-a2', 'pending')],
		followIntent: ['live-1'],
		friendInvite: {
			gameId: 'live-2',
			url: 'https://play.fortemate.com/live/live-2?seat=s&as=white',
		},
		totalLocalGames: 2,
		omittedLocalGames: 0,
		omittedPendingGames: 0,
		...overrides,
	};
}

async function clearStorageAndDb() {
	localStorage.clear();
	sessionStorage.clear();
	const db = await getDB();
	const tx = db.transaction('local_games', 'readwrite');
	await tx.store.clear();
	await tx.done;
}

describe('handoff storage and conflict resolution', () => {
	beforeEach(async () => {
		vi.restoreAllMocks();
		await clearStorageAndDb();
	});

	it('collectGuestSnapshot never mints a guestId when storage is empty', async () => {
		const snapshot = await collectGuestSnapshot(
			'https://fortemate.com',
			'https://play.fortemate.com',
		);
		expect(snapshot.guestId).toBeNull();
		expect(peekGuestId()).toBeNull();
	});

	it('auto-applies when target is empty (Order 1: old -> new) and merges games without overwriting', async () => {
		vi.spyOn(outbox, 'flushOutbox').mockResolvedValue({
			created: 0,
			exists: 0,
			rejected: 0,
			error: 0,
		});
		const payload = incomingPayload();
		const targetState = await inspectTargetState(peekGuestId());

		const decision = classifyHandoff({
			payload,
			referrer: 'https://fortemate.com/play',
			allowedSourceOrigins: ALLOWED,
			targetState,
		});
		expect(decision).toEqual({ kind: 'auto-apply', preserveExistingPrefs: false });

		if (decision.kind === 'auto-apply') {
			const res = await applyGuestHandoff(payload, 'use-incoming', {
				preserveExistingPrefs: decision.preserveExistingPrefs,
				targetOrigin: 'https://play.fortemate.com',
			});
			expect(res).toMatchObject({ ok: true, appliedIdentity: true, importedGames: 2 });
			expect(getGuestId()).toBe(GUEST_A);
			expect(localStorage.getItem('dicechess-theme')).toBe('light');
			expect(JSON.parse(sessionStorage.getItem(FOLLOW_INTENT_KEY) ?? '[]')).toEqual(['live-1']);
			expect(JSON.parse(sessionStorage.getItem(FRIEND_INVITE_STORAGE_KEY) ?? '{}')).toEqual({
				gameId: 'live-2',
				url: 'https://play.fortemate.com/live/live-2?seat=s&as=white',
			});
		}

		// Repeat trip during parallel operation with an edited preference and a new game
		localStorage.setItem('dicechess-theme', 'dark');
		const repeatPayload = incomingPayload({
			localGames: [
				makeGame('game-a1', 'synced', -1), // already present on target -> must NOT overwrite
				makeGame('game-a3', 'pending', 1), // newly played on old origin -> merges
			],
			totalLocalGames: 2,
		});
		const repeatDecision = classifyHandoff({
			payload: repeatPayload,
			referrer: 'https://fortemate.com/play',
			allowedSourceOrigins: ALLOWED,
			targetState: await inspectTargetState(peekGuestId()),
		});
		expect(repeatDecision).toEqual({ kind: 'auto-apply', preserveExistingPrefs: true });

		if (repeatDecision.kind === 'auto-apply') {
			const res = await applyGuestHandoff(repeatPayload, 'use-incoming', {
				preserveExistingPrefs: repeatDecision.preserveExistingPrefs,
				targetOrigin: 'https://play.fortemate.com',
			});
			expect(res).toMatchObject({ ok: true, importedGames: 1 });
			expect(localStorage.getItem('dicechess-theme')).toBe('dark');
			const all = await getAllLocalGames();
			const existingA1 = all.find((g) => g.id === 'game-a1');
			expect(existingA1?.result).toBe(1);
			expect(all.map((g) => g.id).sort()).toEqual(['game-a1', 'game-a2', 'game-a3']);
		}
	});

	it('protects existing target data on Order 2 (new first -> old -> new) and handles both user choices', async () => {
		setGuestId(GUEST_B);
		localStorage.setItem('dicechess-theme', 'dark');
		await saveLocalGame(makeGame('game-b1', 'synced'));

		const payload = incomingPayload();
		const targetState = await inspectTargetState(peekGuestId());
		const decision = classifyHandoff({
			payload,
			referrer: 'https://fortemate.com/play',
			allowedSourceOrigins: ALLOWED,
			targetState,
		});
		expect(decision).toEqual({ kind: 'confirm', reason: 'different-identity' });

		// Visitor chooses to keep current profile and add missing games
		await applyGuestHandoff(payload, 'keep-target-merge-games', {
			targetOrigin: 'https://play.fortemate.com',
		});
		expect(getGuestId()).toBe(GUEST_B);
		expect(localStorage.getItem('dicechess-theme')).toBe('dark');
		const allAfterKeep = await getAllLocalGames();
		expect(allAfterKeep.map((g) => g.id).sort()).toEqual(['game-a1', 'game-a2', 'game-b1']);

		// Or visitor chooses to switch identity and keep merged games
		await applyGuestHandoff(payload, 'use-incoming', {
			preserveExistingPrefs: false,
			targetOrigin: 'https://play.fortemate.com',
		});
		expect(getGuestId()).toBe(GUEST_A);
		expect(localStorage.getItem('dicechess-theme')).toBe('light');
		const allAfterSwitch = await getAllLocalGames();
		expect(allAfterSwitch.map((g) => g.id).sort()).toEqual(['game-a1', 'game-a2', 'game-b1']);
	});

	it('requires confirmation on stripped referrer and rejects untrusted third-party referrers', async () => {
		const payload = incomingPayload();
		const emptyTarget = await inspectTargetState(peekGuestId());

		expect(
			classifyHandoff({
				payload,
				referrer: '',
				allowedSourceOrigins: ALLOWED,
				targetState: emptyTarget,
			}),
		).toEqual({ kind: 'confirm', reason: 'unverified-referrer' });

		expect(
			classifyHandoff({
				payload,
				referrer: 'https://evil.example/bounce',
				allowedSourceOrigins: ALLOWED,
				targetState: emptyTarget,
			}),
		).toEqual({ kind: 'reject' });
	});

	it('preserves each pending game original guest identity across keep and switch merges', async () => {
		vi.spyOn(liveApi, 'isLiveEnabled').mockReturnValue(true);
		const postSpy = vi
			.spyOn(ingestClient, 'postGame')
			.mockResolvedValue({ outcome: 'created', status: 201 });

		// Target has pending game played by GUEST_B; incoming brings pending game played by GUEST_A.
		setGuestId(GUEST_B);
		await saveLocalGame({
			...makeGame('target-pending-b', 'pending'),
			start_time: '2026-12-16T09:00:00Z',
		});

		const payload = incomingPayload({
			localGames: [
				{ ...makeGame('incoming-pending-a', 'pending'), start_time: '2026-12-16T08:00:00Z' },
			],
			totalLocalGames: 1,
		});

		await applyGuestHandoff(payload, 'keep-target-merge-games', {
			previousTargetGuestId: GUEST_B,
			targetOrigin: 'https://play.fortemate.com',
		});
		await vi.waitFor(() => expect(postSpy).toHaveBeenCalledTimes(2));
		expect(
			postSpy.mock.calls.map(([req]) => [req.started_at, req.white_player?.external_id]),
		).toEqual(
			expect.arrayContaining([
				['2026-12-16T09:00:00Z', GUEST_B],
				['2026-12-16T08:00:00Z', GUEST_A],
			]),
		);

		// Now switch to incoming profile with a new target pending game + another incoming pending game.
		postSpy.mockClear();
		await clearStorageAndDb();
		setGuestId(GUEST_B);
		await saveLocalGame({
			...makeGame('target-pending-b2', 'pending'),
			start_time: '2026-12-16T11:00:00Z',
		});
		const switchPayload = incomingPayload({
			localGames: [
				{ ...makeGame('incoming-pending-a2', 'pending'), start_time: '2026-12-16T10:00:00Z' },
			],
			totalLocalGames: 1,
		});
		await applyGuestHandoff(switchPayload, 'use-incoming', {
			previousTargetGuestId: GUEST_B,
			targetOrigin: 'https://play.fortemate.com',
		});
		await vi.waitFor(() => expect(postSpy).toHaveBeenCalledTimes(2));
		expect(
			postSpy.mock.calls.map(([req]) => [req.started_at, req.white_player?.external_id]),
		).toEqual(
			expect.arrayContaining([
				['2026-12-16T11:00:00Z', GUEST_B],
				['2026-12-16T10:00:00Z', GUEST_A],
			]),
		);
	});

	it('validates imported botStats JSON and aborts switch if identity persistence fails', async () => {
		await applyGuestHandoff(
			incomingPayload({
				localStorage: { botStats: 'null' },
				localGames: [],
				totalLocalGames: 0,
			}),
			'use-incoming',
			{ targetOrigin: 'https://play.fortemate.com' },
		);
		expect(() => botStatsStore.recordResult('greedy', 'win')).not.toThrow();

		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new Error('QuotaExceededError');
		});
		const failed = await applyGuestHandoff(incomingPayload(), 'use-incoming', {
			targetOrigin: 'https://play.fortemate.com',
		});
		expect(failed).toEqual({ ok: false, reason: 'identity-write-failed' });
	});
});

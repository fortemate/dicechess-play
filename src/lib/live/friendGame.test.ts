import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFriendGame } from './friendGame';
import { recallFriendInvite } from './friendInvite';

/*
 * Creating a game by link (#256, #276): one request that asks the server to hold the game until the
 * friend has joined, the creator's own board as the answer, and the friend's link kept for that
 * board. The server's response is play-api#334's own fixture.
 */
vi.mock('#lib/ingest/guestIdentity.js', () => ({ getGuestUuid: () => 'guest-1' }));

const fixtures = JSON.parse(
	readFileSync(path.join(process.cwd(), 'src/lib/live/fixtures/startup/startup-v1.json'), 'utf8'),
);

describe('createFriendGame', () => {
	beforeEach(() => {
		vi.stubEnv('VITE_PLAY_API_URL', 'http://api.test');
		sessionStorage.clear();
	});
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
	});

	it('asks the server to hold the game until the friend has joined', async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValue({ ok: true, json: async () => fixtures.createdWaiting });
		vi.stubGlobal('fetch', fetchMock);

		await createFriendGame(
			{ Fischer: { initialSeconds: 600, incrementSeconds: 10 } },
			'White',
			'https://play.test',
		);

		const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
		expect(body).toEqual({
			white: 'guest-1',
			black: 'guest-1',
			timeControl: { Fischer: { initialSeconds: 600, incrementSeconds: 10 } },
			awaitJoins: true,
		});
	});

	it('opens the creator board and keeps the other seat for the friend', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({ ok: true, json: async () => fixtures.createdWaiting }),
		);

		const board = await createFriendGame(null, 'White', 'https://play.test');
		const gameId: string = fixtures.createdWaiting.gameId;

		expect(board).toContain(`/live/${gameId}`);
		expect(board).toContain('example-white-capability');
		const friendLink = recallFriendInvite(gameId);
		expect(friendLink).toContain('example-black-capability');
		expect(friendLink).not.toContain('example-white-capability');
	});

	it('works the same with a server that started the game at once', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({ ok: true, json: async () => fixtures.createdStarted }),
		);

		const board = await createFriendGame(null, 'Black', 'https://play.test');
		expect(board).toContain('example-black-capability');
		expect(recallFriendInvite(fixtures.createdStarted.gameId)).toContain(
			'example-white-capability',
		);
	});

	it('hands over the invitation once the server confirms the requested variant', async () => {
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({ ...fixtures.createdWaiting, gameRules: { presetId: 'opening-pawn' } }),
		});
		vi.stubGlobal('fetch', fetchMock);

		const board = await createFriendGame(null, 'White', 'https://play.test', 'opening-pawn');
		const gameId: string = fixtures.createdWaiting.gameId;
		const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
		expect(body).toEqual({
			white: 'guest-1',
			black: 'guest-1',
			awaitJoins: true,
			variantId: 'opening-pawn',
		});
		expect(board).toContain('example-white-capability');
		expect(recallFriendInvite(gameId)).toContain('example-black-capability');
	});

	it.each([undefined, { presetId: 'dice-chess-960' }])(
		'keeps the invitation private without confirmation of the requested variant (%j)',
		async (gameRules) => {
			vi.stubGlobal(
				'fetch',
				vi.fn().mockResolvedValue({
					ok: true,
					json: async () => ({ ...fixtures.createdWaiting, gameRules }),
				}),
			);

			await expect(
				createFriendGame(null, 'White', 'https://play.test', 'opening-pawn'),
			).rejects.toThrow('Server did not confirm the requested game variant');
			expect(recallFriendInvite(fixtures.createdWaiting.gameId)).toBeNull();
		},
	);
});

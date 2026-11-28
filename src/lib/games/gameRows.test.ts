import { describe, expect, it } from 'vitest';
import { gameRow, sourceCounts } from './gameRows';
import type { PlayerGame, PlayerOpponent } from './gamesApi';
import type { LocalGameRecord } from '../localGamesDB';

const local = (over: Partial<LocalGameRecord> = {}): LocalGameRecord => ({
	id: 'local-1',
	bot_id: 'bot:greedy',
	player_color: 'WHITE',
	result: 1,
	start_time: '2026-11-27T11:05:00Z',
	sync_status: 'synced',
	moves_history: [],
	end_reason: 'mate',
	...over,
});

const live = (over: Partial<PlayerGame> = {}): PlayerGame => ({
	gameId: 'game-1',
	seat: 'Black',
	opponent: { kind: 'Bot', name: 'north cedar-4', rating: 1510.4 },
	result: 'loss',
	rated: true,
	termination: 'king_captured',
	timeControl: 'Fischer(300,3)',
	finishedAt: '2026-11-27T14:20:00Z',
	...over,
});

const row = (game: LocalGameRecord | PlayerGame) =>
	gameRow('gameId' in game ? { source: 'live', game } : { source: 'local', game });

describe('gameRow — a game saved on the device', () => {
	it('is a practice game against a bot, replayed from the device route', () => {
		expect(row(local())).toMatchObject({
			key: 'local-1',
			replay: { route: '/games/[id]', id: 'local-1' },
			result: 'win',
			opponent: 'Greedy',
			bot: true,
			kind: 'Practice',
			playedAt: '2026-11-27T11:05:00Z',
		});
		expect(row(local()).rating).toBeUndefined();
	});

	it('reads the result from the side the visitor played', () => {
		expect(row(local({ player_color: 'BLACK', result: 1 })).result).toBe('loss');
		expect(row(local({ player_color: 'BLACK', result: -1 })).result).toBe('win');
		expect(row(local({ result: 0 })).result).toBe('draw');
	});

	it('names the colour played and how the game ended, or the colour alone for an old record', () => {
		expect(row(local({ player_color: 'BLACK', end_reason: 'resign' })).summary).toMatch(
			/^Black · \S/,
		);
		expect(row(local({ end_reason: null })).summary).toBe('White');
	});

	it('gives the clock in the units the practice game stores, or says there was none', () => {
		expect(row(local({ time_limit: 5, time_bonus: 3 })).speed).toBe('5 + 3');
		expect(row(local()).speed).toBe('No clock');
	});

	it('says when the record has not reached the server, and nothing once it has', () => {
		expect(row(local({ sync_status: 'pending' })).note).toBe('Saving…');
		expect(row(local({ sync_status: 'quarantined' })).note).toBe('On this device only');
		expect(row(local()).note).toBeNull();
	});
});

describe('gameRow — a game the server recorded', () => {
	it('carries the opponent with its rating and is replayed from the public route', () => {
		expect(row(live())).toMatchObject({
			key: 'game-1',
			replay: { route: '/replay/[id]', id: 'game-1' },
			result: 'loss',
			opponent: 'north cedar-4',
			bot: true,
			rating: 1510.4,
			summary: 'Black · King captured',
			speed: '5 + 3',
			playedAt: '2026-11-27T14:20:00Z',
			note: null,
		});
	});

	it('words the kind from the flag alone: an unrated game is not called casual or training', () => {
		expect(row(live({ rated: true })).kind).toBe('Rated');
		expect(row(live({ rated: false })).kind).toBe('Not rated');
	});

	it('names an opponent without a name, shows no bot tag and invents no rating for them', () => {
		const anonymous = row(live({ opponent: { kind: 'Human', name: null } }));
		expect(anonymous.opponent).toBe('Anonymous opponent');
		expect(anonymous.bot).toBe(false);
		expect(anonymous.rating).toBeUndefined();
	});

	it('still says something for an ending this client does not know', () => {
		expect(row(live({ termination: 'some_future_wire_enum' })).summary).toMatch(/^Black · \S/);
	});

	it('reads the time control as the server writes it', () => {
		expect(row(live({ timeControl: 'SuddenDeath(600)' })).speed).toBe('10 min');
		expect(row(live({ timeControl: 'Unlimited' })).speed).toBe('Unlimited');
	});
});

describe('sourceCounts', () => {
	const opponent = (games: number) => ({ games }) as PlayerOpponent;

	it('adds the device games to the online total of the opponents summary', () => {
		expect(sourceCounts(128, [opponent(18), opponent(12), opponent(31)])).toEqual({
			all: 189,
			online: 61,
			device: 128,
		});
	});

	it('is all zeroes for a visitor who has not played', () => {
		expect(sourceCounts(0, [])).toEqual({ all: 0, online: 0, device: 0 });
	});
});

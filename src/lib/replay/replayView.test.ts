import { describe, expect, it } from 'vitest';
import {
	botSeats,
	deviceClock,
	deviceHeadline,
	serverHeadline,
	serverSide,
	turnCount,
} from './replayView';
import type { TurnBlock } from '../types';

const cedar = { name: 'cedar-4', bot: true, rating: 1510 };
const player = { name: 'PlayerOne', bot: false };

describe('serverSide', () => {
	it('keeps the name, the kind and the recorded rating of a seat', () => {
		expect(serverSide({ kind: 'Bot', name: 'cedar-4', rating: 1510.4 }, 'White')).toEqual({
			name: 'cedar-4',
			bot: true,
			rating: 1510.4,
		});
	});

	it('calls a nameless or missing seat by its colour and invents no rating', () => {
		expect(serverSide({ kind: 'Human', name: null }, 'Black')).toEqual({
			name: 'Black',
			bot: false,
			rating: undefined,
		});
		expect(serverSide(undefined, 'White').name).toBe('White');
	});
});

describe('serverHeadline', () => {
	it('names the winner from the result as White sees it', () => {
		expect(serverHeadline(1, player, cedar)).toBe('PlayerOne won');
		expect(serverHeadline(-1, player, cedar)).toBe('cedar-4 won');
	});

	it('says a draw is a draw', () => {
		expect(serverHeadline(0, player, cedar)).toBe('Draw');
	});
});

describe('deviceHeadline', () => {
	it('speaks to the visitor, whichever colour they played', () => {
		expect(deviceHeadline({ result: 1, player_color: 'WHITE' })).toBe('You won');
		expect(deviceHeadline({ result: 1, player_color: 'BLACK' })).toBe('You lost');
		expect(deviceHeadline({ result: -1, player_color: 'BLACK' })).toBe('You won');
		expect(deviceHeadline({ result: -1, player_color: 'WHITE' })).toBe('You lost');
		expect(deviceHeadline({ result: 0, player_color: 'BLACK' })).toBe('Draw');
	});
});

describe('deviceClock', () => {
	it('says there was no clock when the game stored none', () => {
		expect(deviceClock({})).toBe('No clock');
		expect(deviceClock({ time_limit: null, time_bonus: null })).toBe('No clock');
		expect(deviceClock({ time_limit: 0, time_bonus: 3 })).toBe('No clock');
	});

	it('writes the stored limit as minutes and the increment as seconds', () => {
		// The units the practice game saves: `time_limit` in minutes, `time_bonus` in seconds.
		expect(deviceClock({ time_limit: 5, time_bonus: 3 })).toBe('5 + 3');
		expect(deviceClock({ time_limit: 1, time_bonus: null })).toBe('1 + 0');
		expect(deviceClock({ time_limit: 10, time_bonus: 5 })).toBe('10 + 5');
	});
});

describe('botSeats', () => {
	it('lists the seats a visitor can challenge, White first', () => {
		expect(botSeats(player, cedar)).toEqual([cedar]);
		expect(botSeats(cedar, { name: 'larch-1', bot: true }).map((side) => side.name)).toEqual([
			'cedar-4',
			'larch-1',
		]);
		expect(botSeats(player, { name: 'PlayerTwo', bot: false })).toEqual([]);
	});
});

describe('turnCount', () => {
	it('counts the rows of the move list', () => {
		expect(turnCount([])).toBe(0);
		expect(turnCount([{}, {}, {}] as TurnBlock[])).toBe(3);
	});
});

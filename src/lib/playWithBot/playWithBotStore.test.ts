import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { chess960StartingDfen, type RulesOptions } from '@fortemate/dicechess-engine';
import {
	PlayWithBotStore,
	setDiceChessInstance,
	resetDiceChessInstance,
	supportsPracticeChess960,
} from './playWithBotStore.svelte';
import { preferencesStore } from '../preferencesStore.svelte';
import { initialDrawOfferState } from '../draw/drawRules';
import { playCue } from '../sound';
import * as localGamesDB from '../localGamesDB';
import { MOVE_STEP_MS, PASS_DWELL_MS, ROLL_ANIMATION_MS } from '../timings';

// jsdom has no media playback; the cues the store asks for are what these tests check.
vi.mock('../sound', () => ({ playCue: vi.fn(), preloadSounds: vi.fn() }));
vi.mock('@fortemate/dicechess-engine', () => ({
	DiceChess: {},
	chess960StartingDfen: vi.fn(),
}));
vi.mock('@fortemate/dicechess-engine/rules', () => ({ DiceChess: {} }));

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/**
 * A minimal, deterministic stand-in for the real engine. Legality/move-application don't need to
 * reflect real chess rules here — these tests exercise the store's live/viewed-state bookkeeping,
 * not the engine. `getLegalUciMoves` reports moves available as long as at least one die remains
 * unused (decoded from the dfen's trailing dice-letters field), so a turn's legality tracks however
 * many of the 3 seeded dice have been consumed, without depending on random dice faces.
 */
function createMockDiceChess() {
	// Bumps the halfmove-clock field on every call so successive positions are distinguishable —
	// the board/pieces part is left untouched (so a fixed piece is always findable at a fixed
	// square), but callers checking "did the FEN actually change and restore" have something real
	// to compare against, instead of every call coincidentally returning the identical string.
	const applyMove = vi.fn(
		(dfen: string, _from?: string, _to?: string, _promo?: string, _options?: RulesOptions) => {
			const parts = dfen.trim().split(/\s+/).slice(0, 6);
			parts[4] = String((Number(parts[4]) || 0) + 1);
			return parts.join(' ');
		},
	);
	const getLegalUciMoves = vi.fn((dfen: string) => {
		const diceSuffix = dfen.trim().split(/\s+/)[6] ?? '';
		return diceSuffix.length >= 1 ? ['e2e4'] : [];
	});
	const getLegalTurnTree = vi.fn((dfen: string, _options?: RulesOptions) => {
		const uciMoves = getLegalUciMoves(dfen);
		if (uciMoves.length === 0) return {};
		const diceSuffix = dfen.trim().split(/\s+/)[6] ?? '';
		let tree: Record<string, unknown> = {};
		for (let i = 0; i < Math.max(1, diceSuffix.length); i++) {
			tree = { e2e4: tree };
		}
		return tree;
	});
	const registry = {};
	const getBestMove = vi.fn((_dfen: string, _options?: unknown, _registry?: unknown) => ({
		moves: [{ from: 'e7', to: 'e5', promotion: null }],
	}));
	const endTurn = vi.fn((fen: string, _options?: RulesOptions) => {
		const parts = fen.trim().split(/\s+/);
		parts[1] = parts[1] === 'w' ? 'b' : 'w';
		return parts.join(' ');
	});
	// Both default to "no" so tests unrelated to draw offers are unaffected; override per-test.
	const shouldBotAcceptDraw = vi.fn(
		(_dfen: string, _options?: unknown, _registry?: unknown) => false,
	);
	const shouldBotOfferDraw = vi.fn(
		(_dfen: string, _options?: unknown, _registry?: unknown) => false,
	);
	return {
		registry,
		withOpeningBookBot: vi.fn(() => registry),
		getAvailableBots: vi.fn((): { id: string; supportsChess960?: boolean }[] => []),
		getPlayableDice: vi.fn(
			(_dfen: string, _moves?: string[], _options?: RulesOptions): string | undefined => undefined,
		),
		requiredRandomDice: vi.fn((firstTurn: boolean, options?: RulesOptions) =>
			firstTurn && options?.rollPolicy === 'opening-pawn' ? 2 : 3,
		),
		prepareRoll: vi.fn(
			(randomFaces: readonly number[], firstTurn: boolean, options?: RulesOptions) => ({
				kind: 'pool' as const,
				dice:
					firstTurn && options?.rollPolicy === 'opening-pawn'
						? [1, ...randomFaces]
						: [...randomFaces],
			}),
		),
		applyMove,
		getLegalUciMoves,
		getLegalTurnTree,
		getBestMove,
		endTurn,
		shouldBotAcceptDraw,
		shouldBotOfferDraw,
	};
}

describe('PlayWithBotStore guaranteed opening pawn', () => {
	const options = { rollPolicy: 'opening-pawn' };
	let store: PlayWithBotStore;
	let mock: ReturnType<typeof createMockDiceChess>;

	beforeEach(() => {
		vi.useFakeTimers();
		vi.spyOn(Math, 'random').mockReturnValue(0.8); // every sampled face is a queen
		mock = createMockDiceChess();
		setDiceChessInstance(mock);
		store = new PlayWithBotStore();
		preferencesStore.autoRollDice = false;
	});

	afterEach(() => {
		store.endSession();
		resetDiceChessInstance();
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	async function rollPlayerDice() {
		const rolled = store.rollDice();
		await vi.advanceTimersByTimeAsync(ROLL_ANIMATION_MS);
		await rolled;
	}

	it.each(['white', 'black'] as const)(
		'gives both sides one guaranteed opening pawn when the human plays %s, even if White passes',
		async (humanColor) => {
			// White's first roll passes. Black can spend the pawn, so the bot search also
			// sees the prepared pool when it plays Black.
			mock.getLegalUciMoves.mockImplementation((dfen) => (dfen.includes(' b ') ? ['e7e5'] : []));
			mock.getLegalTurnTree.mockImplementation((dfen) =>
				dfen.includes(' b ') ? { e7e5: {} } : {},
			);
			store.startNewGame(humanColor, 'greedy', true);

			if (humanColor === 'white') {
				await rollPlayerDice();
				await vi.advanceTimersByTimeAsync(PASS_DWELL_MS + ROLL_ANIMATION_MS + MOVE_STEP_MS);
			} else {
				await vi.advanceTimersByTimeAsync(500 + ROLL_ANIMATION_MS + PASS_DWELL_MS);
				await rollPlayerDice();
				store.handleBoardMove('e7', 'e5');
			}

			expect(
				store.turnHistory.map(({ active_color, start_dfen, moves }) => ({
					color: active_color,
					dice: start_dfen.split(' ').at(-1),
					moves: moves.map(({ uci }) => uci),
				})),
			).toEqual([
				{ color: 'WHITE', dice: 'PQQ', moves: [] },
				{ color: 'BLACK', dice: 'pqq', moves: ['e7e5'] },
			]);
			if (humanColor === 'white') {
				const [rolledDfen, botOptions] = mock.getBestMove.mock.calls[0];
				expect(rolledDfen).toContain(' b ');
				expect(rolledDfen.split(' ').at(-1)?.toUpperCase()).toBe('PQQ');
				expect(botOptions).toMatchObject({ algorithm: 'greedy' });
				await rollPlayerDice();
			} else {
				await vi.advanceTimersByTimeAsync(800 + ROLL_ANIMATION_MS);
			}

			expect(mock.requiredRandomDice.mock.calls).toEqual([
				[true, options],
				[true, options],
				[false, options],
			]);
			expect(mock.prepareRoll.mock.calls).toEqual([
				[[5, 5], true, options],
				[[5, 5], true, options],
				[[5, 5, 5], false, options],
			]);
			expect(store.currentDice.map(({ value }) => value)).toEqual(['Q', 'Q', 'Q']);
		},
	);

	it('saves the canonical opening and uses the ordinary setup for the next game by default', async () => {
		const save = vi.spyOn(localGamesDB, 'saveLocalGame').mockResolvedValue();
		const customFen = '4k3/8/8/8/8/8/P7/4K3 w - - 0 1';
		store.customDfen = `${customFen} NNN`;
		store.startNewGame('white', 'greedy', true);
		expect(store.openingPawn).toBe(true);
		expect(store.currentBoardFen).toBe(START_FEN);
		await rollPlayerDice();
		store.resignGame();

		expect(save).toHaveBeenLastCalledWith(
			expect.objectContaining({
				game_rules: {
					preset_id: 'opening-pawn',
					profile: 'dicechesscom',
					layout: 'classical',
					roll_policy: 'opening-pawn',
					revision: 1,
					initial_dfen: START_FEN,
				},
			}),
		);
		await vi.advanceTimersByTimeAsync(1);
		store.startNewGame('white', 'greedy');
		expect(store.openingPawn).toBe(false);
		await rollPlayerDice();
		expect(store.currentDice.map(({ value }) => value)).toEqual(['N', 'N', 'N']);
		expect(mock.requiredRandomDice).toHaveBeenCalledTimes(1);
		expect(mock.prepareRoll).toHaveBeenCalledTimes(1);
		store.resignGame();
		expect(save.mock.lastCall?.[0].game_rules).toBeUndefined();
	});

	it('keeps the opening book bot on classic rules if a caller requests an opening pawn', async () => {
		store.startNewGame('black', 'aggressive-book', true);
		await vi.advanceTimersByTimeAsync(500 + ROLL_ANIMATION_MS);

		expect(store.openingPawn).toBe(false);
		expect(store.currentDice.map(({ value }) => value)).toEqual(['Q', 'Q', 'Q']);
		expect(mock.requiredRandomDice).not.toHaveBeenCalled();
		expect(mock.prepareRoll).not.toHaveBeenCalled();
		expect(mock.getBestMove.mock.calls[0]?.[1]).toMatchObject({ algorithm: 'aggressive-book' });
	});
});

describe('PlayWithBotStore Chess960', () => {
	const chess960 = { layout: 'chess960', rollPolicy: 'standard' };
	const startDfen0 = 'bbqnnrkr/pppppppp/8/8/8/8/PPPPPPPP/BBQNNRKR w KQkq - 0 1';
	const startDfen959 = 'rkrnnqbb/pppppppp/8/8/8/8/PPPPPPPP/RKRNNQBB w KQkq - 0 1';
	const mockStartingDfen = vi.mocked(chess960StartingDfen);
	let store: PlayWithBotStore;
	let mock: ReturnType<typeof createMockDiceChess>;

	beforeEach(() => {
		vi.useFakeTimers();
		mock = createMockDiceChess();
		setDiceChessInstance(mock);
		store = new PlayWithBotStore();
		preferencesStore.autoRollDice = false;
		mock.getAvailableBots.mockReturnValue([{ id: 'greedy', supportsChess960: true }]);
	});

	afterEach(() => {
		store.endSession();
		resetDiceChessInstance();
		mockStartingDfen.mockReset();
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it('requires the selected engine bot to advertise Chess960', () => {
		expect(supportsPracticeChess960('greedy')).toBe(true);
		expect(supportsPracticeChess960('aggressive-book')).toBe(false);
		mock.getAvailableBots.mockReturnValue([{ id: 'greedy' }]);
		expect(supportsPracticeChess960('greedy')).toBe(false);

		store.startNewGame('white', 'greedy', false, 'chess960');
		expect(store.layout).toBe('classical');
		expect(store.currentBoardFen).toBe(START_FEN);
	});

	it.each([
		[false, 'dice-chess-960', 'standard'],
		[true, 'opening-pawn-960', 'opening-pawn'],
	] as const)('saves the starting position even without any turns (%s)', (pawn, preset, policy) => {
		const save = vi.spyOn(localGamesDB, 'saveLocalGame').mockResolvedValue();
		mockStartingDfen.mockReturnValueOnce(startDfen0).mockReturnValueOnce(startDfen959);
		const samples = [65_280, 0, 959];
		const random = crypto.getRandomValues.bind(crypto);
		vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => {
			if (array instanceof Uint16Array && array.length === 1) {
				array[0] = samples.shift()!;
				return array;
			}
			return random(array);
		});
		store.startNewGame('white', 'greedy', pawn, 'chess960');

		expect(mockStartingDfen).toHaveBeenNthCalledWith(1, 0);
		expect(store.currentBoardFen).toBe(startDfen0);
		expect(store.scharnaglNumber).toBe(0);
		store.resignGame();
		expect(save).toHaveBeenLastCalledWith(
			expect.objectContaining({
				game_rules: {
					preset_id: preset,
					profile: 'dicechesscom',
					layout: 'chess960',
					roll_policy: policy,
					revision: 1,
					initial_dfen: startDfen0,
					scharnagl_number: 0,
				},
				moves_history: [],
			}),
		);

		store.startNewGame('white', 'greedy', pawn, 'chess960');
		expect(mockStartingDfen).toHaveBeenNthCalledWith(2, 959);
		expect(store.scharnaglNumber).toBe(959);
		expect(store.currentBoardFen).toBe(startDfen959);
		expect(samples).toEqual([]);
	});

	it('follows king-to-rook castling and renders the roll-rooted continuation', async () => {
		const initialDfen = '4k3/8/8/8/8/8/P7/6KR w H - 0 1';
		const afterCastle = '4k3/8/8/8/8/8/P7/5RK1 w - - 1 1';
		const combined = { ...chess960, rollPolicy: 'opening-pawn' };
		mockStartingDfen.mockReturnValueOnce(initialDfen);
		mock.prepareRoll.mockReturnValue({ kind: 'pool', dice: [6, 4, 1] });
		mock.getLegalTurnTree.mockReturnValue({ g1h1: { a2a3: {} } });
		mock.getPlayableDice.mockImplementation((_dfen, moves) => (moves?.length ? 'P' : 'KRP'));
		mock.applyMove.mockReturnValueOnce(`${afterCastle} P`);
		store.startNewGame('white', 'greedy', true, 'chess960');
		const rolling = store.rollDice();
		await vi.advanceTimersByTimeAsync(ROLL_ANIMATION_MS);
		await rolling;

		const rolled = `${initialDfen} KRP`;
		expect(mock.requiredRandomDice).toHaveBeenCalledWith(true, combined);
		expect(mock.getLegalTurnTree).toHaveBeenCalledWith(rolled, combined);
		expect(store.legalMovesDests.get('g1')).toEqual(['h1']);
		store.handleBoardMove('g1', 'h1');
		expect(mock.applyMove).toHaveBeenCalledWith(rolled, 'g1', 'h1', undefined, combined);
		expect(mock.getPlayableDice).toHaveBeenCalledWith(rolled, ['g1h1'], combined);
		expect(store.currentBoardFen).toBe(afterCastle);
		expect(store.lastMove).toEqual(['g1', 'h1', 'f1']);
		expect(store.currentDice.map(({ used }) => used)).toEqual([true, true, false]);
		expect(store.currentTurnRecord?.moves).toEqual([
			{ uci: 'g1h1', piece: 'K', is_capture: false, fen_after: afterCastle },
		]);
		expect(store.legalMovesDests.get('a2')).toEqual(['a3']);
	});

	it('passes Chess960 options to the bot and records a king–rook swap', async () => {
		const initialDfen = '4k3/8/8/8/8/8/8/5KR1 w G - 0 1';
		const afterCastle = '4k3/8/8/8/8/8/8/5RK1 w - - 1 1';
		mockStartingDfen.mockReturnValueOnce(initialDfen);
		mock.prepareRoll.mockReturnValue({ kind: 'pool', dice: [6, 4, 5] });
		mock.getLegalTurnTree.mockReturnValue({ f1g1: {} });
		mock.getPlayableDice.mockReturnValue('KR');
		mock.getBestMove.mockReturnValue({ moves: [{ from: 'f1', to: 'g1', promotion: null }] });
		mock.applyMove.mockReturnValueOnce(`${afterCastle} Q`);
		store.startNewGame('black', 'greedy', false, 'chess960');
		await vi.advanceTimersByTimeAsync(500 + ROLL_ANIMATION_MS + MOVE_STEP_MS);

		expect(mock.getLegalUciMoves).not.toHaveBeenCalled();
		expect(mock.shouldBotOfferDraw).toHaveBeenCalledWith(
			initialDfen,
			{ algorithm: 'greedy', rules: chess960 },
			mock.registry,
		);
		expect(mock.getBestMove).toHaveBeenCalledWith(
			`${initialDfen} KRQ`,
			expect.objectContaining({ algorithm: 'greedy', rules: chess960 }),
			mock.registry,
		);
		expect(mock.applyMove).toHaveBeenCalledWith(
			`${initialDfen} KRQ`,
			'f1',
			'g1',
			undefined,
			chess960,
		);
		expect(mock.endTurn).toHaveBeenCalledWith(afterCastle, chess960);
		expect(store.lastMove).toEqual(['f1', 'g1']);
		expect(store.historyMap[1].dices.map(({ allowed }) => allowed)).toEqual([true, true, false]);
		expect(store.historyMap[store.maxMoveIndex].dices.map(({ used }) => used)).toEqual([
			true,
			true,
			false,
		]);
		expect(store.turnHistory[0].moves).toEqual([
			{ uci: 'f1g1', piece: 'K', is_capture: false, fen_after: afterCastle },
		]);
	});
});

describe('PlayWithBotStore history scrubbing (issue #55)', () => {
	let store: PlayWithBotStore;
	let mock: ReturnType<typeof createMockDiceChess>;

	beforeEach(() => {
		vi.useFakeTimers();
		mock = createMockDiceChess();
		setDiceChessInstance(mock);
		store = new PlayWithBotStore();
	});

	afterEach(() => {
		store.endSession();
		resetDiceChessInstance();
		vi.useRealTimers();
		preferencesStore.timeLimit = null;
		preferencesStore.timeBonus = 0;
	});

	/** Starts a game with all 3 of the player's first-roll dice seeded as pawns (via customDfen),
	 * so `handleBoardMove('e2', 'e4')` always finds a matching, unused die — no randomness. */
	async function startAndRollPlayerTurn() {
		store.customDfen = `${START_FEN} PPP`;
		store.startNewGame('white', 'greedy');
		const rolled = store.rollDice();
		await vi.advanceTimersByTimeAsync(600); // roll-animation spin
		await rolled;
	}

	it('blocks legal moves and board moves while scrubbed to a past position', async () => {
		await startAndRollPlayerTurn();
		expect(store.gameStatus).toBe('playing');

		store.handleBoardMove('e2', 'e4'); // 1 of 3 dice used; 2 remain, turn continues
		expect(store.maxMoveIndex).toBe(1);
		expect(store.gameStatus).toBe('playing');
		expect(store.legalMovesDests.size).toBeGreaterThan(0); // sanity: live, still movable

		store.setMoveIndex(0);
		expect(store.isViewingHistory).toBe(true);
		expect(store.legalMovesDests.size).toBe(0);

		const historyKeysBefore = Object.keys(store.historyMap).length;
		store.handleBoardMove('e2', 'e4');
		expect(store.maxMoveIndex).toBe(1); // unchanged — the move was rejected, not appended
		expect(Object.keys(store.historyMap)).toHaveLength(historyKeysBefore);
	});

	it('shows the historical position while scrubbed and the true live position on return', async () => {
		await startAndRollPlayerTurn();
		const fenBeforeMove = store.currentBoardFen;
		store.handleBoardMove('e2', 'e4');
		const liveFenAfterMove = store.currentBoardFen;
		const liveDiceBeforeScrub = store.currentDice.map((d) => ({ ...d }));
		expect(liveFenAfterMove).not.toBe(fenBeforeMove); // sanity: the move actually changed the live fen

		store.setMoveIndex(0);
		expect(store.currentBoardFen).toBe(fenBeforeMove); // scrubbed view shows the pre-move position
		expect(store.currentBoardFen).toBe(store.historyMap['0'].fen);
		expect(store.activeColor).toBe(store.historyMap['0'].active_color);
		expect(store.currentDice).toEqual(store.historyMap['0'].dices);

		store.setMoveIndex(store.maxMoveIndex);
		expect(store.isViewingHistory).toBe(false);
		expect(store.currentBoardFen).toBe(liveFenAfterMove); // live position, unaffected by the excursion
		expect(store.currentDice).toEqual(liveDiceBeforeScrub);

		// The live game must still be fully playable after the excursion into history.
		store.handleBoardMove('e2', 'e4');
		expect(store.maxMoveIndex).toBe(2);
	});

	it("keeps the bot's move application reading the live position even when scrubbed mid-turn", async () => {
		await startAndRollPlayerTurn();
		// Exhaust all 3 dice so the turn passes to the bot.
		store.handleBoardMove('e2', 'e4');
		store.handleBoardMove('e2', 'e4');
		store.handleBoardMove('e2', 'e4');
		expect(store.gameStatus).toBe('bot_thinking');

		await vi.advanceTimersByTimeAsync(800); // completeMoveLogic's handoff delay -> botTurn() starts
		await vi.advanceTimersByTimeAsync(600); // bot's own roll-animation spin

		// By now botTurn() has already rolled and selected its move (selectBestMove is called
		// synchronously right after the roll settles, with no `await` in between — there's no real
		// window for a scrub to land before this call, so it's a plain sanity check, not a race test).
		const [dfenUsedForSelection, , registry] = mock.getBestMove.mock.calls.at(-1)!;
		expect(dfenUsedForSelection).toContain(' b ');
		expect(registry).toBe(mock.registry);

		// botTurn() is now suspended inside its per-move `await sleep(1000)`, about to apply its move —
		// this IS a real yield point, and the one issue #55 was actually about. Scrub away from live
		// right before that resolves.
		store.setMoveIndex(0);
		expect(store.isViewingHistory).toBe(true);
		expect(store.currentBoardFen).toBe(store.historyMap['0'].fen);

		await vi.advanceTimersByTimeAsync(1000); // lets the bot's move-application logic run

		// The move must have been validated/applied against the true live (post-toggle, black-to-move)
		// position — not the position the display was scrubbed to (the white-to-move initial roll).
		const dfenUsedForApplication = mock.applyMove.mock.calls.at(-1)?.[0] as string;
		expect(dfenUsedForApplication).toContain(' b ');
		expect(store.historyMap['0'].fen).toContain(' w '); // proves the scrubbed view really did differ

		// Still scrubbed — the freshly-appended bot move must not have disturbed the display.
		expect(store.currentBoardFen).toBe(store.historyMap['0'].fen);

		store.setMoveIndex(store.maxMoveIndex);
		expect(store.isViewingHistory).toBe(false);
		expect(store.activeColor).toBe('w'); // turn handed back to the player, now viewed live
	});

	it('blocks scrubbing only for an in-progress promotion, not draw or double offers', async () => {
		await startAndRollPlayerTurn();
		store.handleBoardMove('e2', 'e4');
		expect(store.maxMoveIndex).toBe(1);

		store.pendingPromotion = {
			orig: 'e2',
			dest: 'e4',
			color: 'w',
			availablePieces: ['q'],
			dieIndex: 0,
		};
		store.setMoveIndex(0);
		expect(store.isViewingHistory).toBe(false);
		store.pendingPromotion = null;

		// Draw/double offers must NOT block navigation: the offer flows read the live board directly,
		// and the player may want to check the live position before deciding.
		store.drawState = {
			armed: [],
			pending: { by: 'player' },
			lastOfferBy: 'player',
			turnsSinceLastOffer: 0,
		};
		store.setMoveIndex(0);
		expect(store.isViewingHistory).toBe(true);
		store.setMoveIndex(store.maxMoveIndex);
		store.drawState = initialDrawOfferState();

		store.activeDoubleOffer = 'bot';
		store.setMoveIndex(0);
		expect(store.isViewingHistory).toBe(true);
		store.setMoveIndex(store.maxMoveIndex);
		store.activeDoubleOffer = null;
	});

	it("keeps the wall-clock timer decrementing the live side's time regardless of what's displayed", async () => {
		preferencesStore.timeLimit = 5;
		preferencesStore.timeBonus = 0;

		await startAndRollPlayerTurn();
		store.handleBoardMove('e2', 'e4');
		store.handleBoardMove('e2', 'e4');
		store.handleBoardMove('e2', 'e4');
		expect(store.gameStatus).toBe('bot_thinking');

		await vi.advanceTimersByTimeAsync(800); // liveActiveColor flips to the bot's ('b')

		// Scrub to the initial roll, which displays 'w' as the active color.
		store.setMoveIndex(0);
		expect(store.activeColor).toBe('w');

		const whiteBefore = store.whiteTimeLeft;
		const blackBefore = store.blackTimeLeft;
		await vi.advanceTimersByTimeAsync(300);

		expect(store.blackTimeLeft).toBeLessThan(blackBefore); // the true (live) side's clock ticks down
		expect(store.whiteTimeLeft).toBe(whiteBefore); // the scrubbed-display side's clock does not
	});

	it('correctly derives initial active color from custom starting FEN and schedules bot/player start accordingly', async () => {
		// Custom FEN with Black to move
		const blackStartFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1';
		store.customDfen = blackStartFen;

		// 1. Player is White, Bot is Black (so Black/Bot to move first)
		store.startNewGame('white', 'greedy');
		expect(store.activeColor).toBe('b');
		expect(store.gameStatus).toBe('bot_thinking');

		store.endSession();

		// 2. Player is Black, Bot is White (so Black/Player to move first)
		store.startNewGame('black', 'greedy');
		expect(store.activeColor).toBe('b');
		expect(store.gameStatus).toBe('rolling');
	});

	it('passes correct activeColor argument to buildDfen calls during player and bot turns', async () => {
		// Start a game where it's black's turn to move first
		const blackStartFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1';
		store.customDfen = `${blackStartFen} ppp`;
		store.startNewGame('black', 'greedy'); // Player is black, starts with roll

		// Player rolls dice
		const rolled = store.rollDice();
		await vi.advanceTimersByTimeAsync(600);
		await rolled;

		// Check that the legal moves calculation received lowercase dice pool 'ppp'
		const lastLegalMovesCall = (mock.getLegalTurnTree.mock.calls.at(-1)?.[0] ??
			mock.getLegalUciMoves.mock.calls.at(-1)?.[0]) as string;
		expect(lastLegalMovesCall).toContain(' b ');
		const parts = lastLegalMovesCall.trim().split(/\s+/);
		const diceSuffix = parts[6] ?? '';
		expect(diceSuffix).toBe('ppp');
	});
});

describe('PlayWithBotStore lastMove (issue #75)', () => {
	let store: PlayWithBotStore;
	let mock: ReturnType<typeof createMockDiceChess>;

	beforeEach(() => {
		vi.useFakeTimers();
		mock = createMockDiceChess();
		setDiceChessInstance(mock);
		store = new PlayWithBotStore();
	});

	afterEach(() => {
		store.endSession();
		resetDiceChessInstance();
		vi.useRealTimers();
	});

	async function startAndRollPlayerTurn() {
		store.customDfen = `${START_FEN} PPP`;
		store.startNewGame('white', 'greedy');
		const rolled = store.rollDice();
		await vi.advanceTimersByTimeAsync(600);
		await rolled;
	}

	it('is undefined before any move (a fresh roll)', async () => {
		await startAndRollPlayerTurn();
		expect(store.lastMove).toBeUndefined();
	});

	it('highlights the move just played, live', async () => {
		await startAndRollPlayerTurn();
		store.handleBoardMove('e2', 'e4');
		expect(store.lastMove).toEqual(['e2', 'e4']);
	});

	it('follows history navigation: no highlight on the roll, the move on its own entry', async () => {
		await startAndRollPlayerTurn();
		store.handleBoardMove('e2', 'e4'); // historyMap['1'], maxMoveIndex 1

		store.setMoveIndex(0); // the roll entry — no move yet
		expect(store.lastMove).toBeUndefined();

		store.setMoveIndex(1); // the move entry
		expect(store.lastMove).toEqual(['e2', 'e4']);
	});
});

describe('PlayWithBotStore draw offers (shared lifecycle, #74)', () => {
	let store: PlayWithBotStore;
	let mock: ReturnType<typeof createMockDiceChess>;

	beforeEach(() => {
		vi.useFakeTimers();
		mock = createMockDiceChess();
		setDiceChessInstance(mock);
		store = new PlayWithBotStore();
		preferencesStore.drawOfferPolicy = 'ask';
		preferencesStore.autoRollDice = false;
	});

	afterEach(() => {
		store.endSession();
		resetDiceChessInstance();
		vi.useRealTimers();
		preferencesStore.drawOfferPolicy = 'ask';
		preferencesStore.autoRollDice = false;
		preferencesStore.timeLimit = null;
		preferencesStore.timeBonus = 0;
	});

	async function startAndRollPlayerTurn() {
		store.customDfen = `${START_FEN} PPP`;
		store.startNewGame('white', 'greedy');
		const rolled = store.rollDice();
		await vi.advanceTimersByTimeAsync(600);
		await rolled;
	}

	/** Spends all three dice, which is what completes the player's turn. */
	function playOutPlayerTurn() {
		store.handleBoardMove('e2', 'e4');
		store.handleBoardMove('e2', 'e4');
		store.handleBoardMove('e2', 'e4');
	}

	it('arms in any phase and delivers nothing until the turn completes', async () => {
		expect(store.canArmDrawOffer).toBe(false); // idle, before any game starts

		await startAndRollPlayerTurn();
		expect(store.canArmDrawOffer).toBe(true);
		expect(store.drawOfferControlState).toBe('idle');

		store.toggleArmDrawOffer();
		expect(store.isDrawOfferArmed).toBe(true);
		expect(store.drawOfferControlState).toBe('armed');
		expect(store.activeDrawOffer).toBeNull(); // silent: the bot knows nothing yet

		store.toggleArmDrawOffer(); // withdrawing is always allowed
		expect(store.isDrawOfferArmed).toBe(false);

		store.toggleArmDrawOffer();
		playOutPlayerTurn();

		expect(store.activeDrawOffer).toBe('player');
		expect(store.isDrawOfferArmed).toBe(false); // consumed by delivery
		expect(store.drawOfferControlState).toBe('pending');
	});

	it('delivers an armed offer on a forced pass — the case the standing flag exists for', async () => {
		await startAndRollPlayerTurn();
		playOutPlayerTurn();

		// From here nobody has a legal move, which is what a K-vs-K endgame looks like: both sides
		// roll and forfeit, and most turns would carry no offer at all under a per-turn click.
		mock.getLegalUciMoves.mockReturnValue([]);
		await vi.advanceTimersByTimeAsync(5000); // the bot's own forfeited turn, back to the player
		expect(store.gameStatus).toBe('rolling');

		store.toggleArmDrawOffer();
		const rolled = store.rollDice();
		await vi.advanceTimersByTimeAsync(600);
		await rolled;

		expect(store.gameStatus).toBe('bot_thinking'); // turn forfeited: nothing was played
		expect(store.activeDrawOffer).toBe('player'); // …and the offer still went out with the pass
	});

	it('has the bot answer at its own pre-roll gate, on the position already flipped to its side', async () => {
		mock.shouldBotAcceptDraw.mockReturnValue(true);
		await startAndRollPlayerTurn();
		store.toggleArmDrawOffer();
		playOutPlayerTurn();

		await vi.advanceTimersByTimeAsync(800); // handoff dwell, then botTurn() reaches its gate
		expect(mock.shouldBotAcceptDraw).not.toHaveBeenCalled(); // not before the bot has thought
		await vi.advanceTimersByTimeAsync(1200);

		expect(mock.shouldBotAcceptDraw).toHaveBeenCalledTimes(1);
		const [dfen, , registry] = mock.shouldBotAcceptDraw.mock.calls[0];
		expect(dfen.split(/\s+/)[1]).toBe('b'); // the bot's own perspective
		expect(dfen.split(/\s+/)).toHaveLength(6); // no dice: none are rolled at a pre-roll gate
		expect(registry).toBe(mock.registry);
		expect(mock.getBestMove).not.toHaveBeenCalled(); // answered before it ever rolled

		expect(store.gameStatus).toBe('draw');
		expect(store.gameEndReason).toBe('agreement');
	});

	it('keeps the game going on a decline, with the right to offer now the bot’s', async () => {
		mock.shouldBotAcceptDraw.mockReturnValue(false);
		await startAndRollPlayerTurn();
		store.toggleArmDrawOffer();
		playOutPlayerTurn();
		await vi.advanceTimersByTimeAsync(2000);

		expect(store.activeDrawOffer).toBeNull();
		expect(store.gameStatus).not.toBe('draw');
		// The right passed on delivery and, by default, never comes back: one offer per player.
		expect(store.canArmDrawOffer).toBe(false);
		expect(store.drawOfferControlState).toBe('forbidden');
		expect(store.drawTurnsUntilAvailable).toBeNull();
	});

	it('rides the bot’s offer out on its completed turn and suspends the player’s auto-roll', async () => {
		preferencesStore.autoRollDice = true;
		mock.shouldBotOfferDraw.mockReturnValue(true);
		await startAndRollPlayerTurn();
		playOutPlayerTurn();

		await vi.advanceTimersByTimeAsync(800); // botTurn() starts and arms its offer
		expect(mock.shouldBotOfferDraw.mock.calls[0][2]).toBe(mock.registry);
		expect(store.drawState.armed).toEqual(['bot']);
		expect(store.activeDrawOffer).toBeNull(); // armed, but nothing delivered mid-turn
		await vi.advanceTimersByTimeAsync(5000); // the bot's roll and moves, then its turn completes
		expect(mock.getBestMove.mock.calls[0][2]).toBe(mock.registry);
		expect(mock.withOpeningBookBot).toHaveBeenCalledTimes(1);

		expect(store.activeDrawOffer).toBe('bot');
		expect(store.isPreRollResponder).toBe(true);
		expect(store.isPreRollGateActive).toBe(true);
		expect(store.drawOfferControlState).toBe('hidden'); // the gate owns the decision

		await vi.advanceTimersByTimeAsync(2000); // auto-roll must stay suspended while it is pending
		expect(store.currentDice).toHaveLength(0);
		expect(store.gameStatus).toBe('rolling');
	});

	it('rolls the dice when the player declines at the gate, and ends the game when they accept', async () => {
		mock.shouldBotOfferDraw.mockReturnValue(true);
		await startAndRollPlayerTurn();
		playOutPlayerTurn();
		await vi.advanceTimersByTimeAsync(5800);
		expect(store.isPreRollResponder).toBe(true);

		store.respondDraw(false);
		await vi.advanceTimersByTimeAsync(600); // the roll the decline stands for
		expect(store.activeDrawOffer).toBeNull();
		expect(store.currentDice.length).toBeGreaterThan(0);
		expect(store.gameStatus).toBe('playing');

		// The bot has spent its own right, so a second offer is the player's to make — after which
		// accepting one is only possible for the side being asked.
		store.drawState = {
			armed: [],
			pending: { by: 'bot' },
			lastOfferBy: 'bot',
			turnsSinceLastOffer: 0,
		};
		store.dice.currentDice = [];
		store.gameStatus = 'rolling';
		expect(store.isPreRollResponder).toBe(true);

		store.respondDraw(true);
		expect(store.gameStatus).toBe('draw');
		expect(store.gameEndReason).toBe('agreement');
	});

	it('keeps the responder’s clock running while an offer waits — the whole point of the gate', async () => {
		preferencesStore.timeLimit = 5;
		preferencesStore.timeBonus = 0;
		mock.shouldBotOfferDraw.mockReturnValue(true);
		await startAndRollPlayerTurn();
		playOutPlayerTurn();
		await vi.advanceTimersByTimeAsync(5800);
		expect(store.isPreRollResponder).toBe(true);

		const before = store.playerTimeLeft;
		await vi.advanceTimersByTimeAsync(2000);

		// Holding a delivered offer must cost the responder time; freezing the clock here is exactly
		// the DiceChess.com abuse ADR 006 §4.5 exists to make impossible.
		expect(store.playerTimeLeft).toBeLessThanOrEqual(before - 1900);
	});

	it('answers for a player who has asked never to be interrupted by an offer', async () => {
		preferencesStore.drawOfferPolicy = 'autoDecline';
		mock.shouldBotOfferDraw.mockReturnValue(true);
		await startAndRollPlayerTurn();
		playOutPlayerTurn();
		await vi.advanceTimersByTimeAsync(5800);

		expect(store.activeDrawOffer).toBeNull(); // declined on arrival
		expect(store.isPreRollGateActive).toBe(false);
		expect(store.gameStatus).toBe('rolling');
		// The bot still spent its right on the offer, exactly as if a human had declined by hand.
		expect(store.drawState.lastOfferBy).toBe('bot');
	});

	it('ignores an answer from a player who is not the one being asked', async () => {
		await startAndRollPlayerTurn();
		expect(store.activeDrawOffer).toBeNull();

		store.respondDraw(true);
		expect(store.gameStatus).toBe('playing');

		store.toggleArmDrawOffer();
		playOutPlayerTurn();
		expect(store.activeDrawOffer).toBe('player');

		store.respondDraw(true); // the offerer cannot accept their own offer
		expect(store.activeDrawOffer).toBe('player');
		expect(store.gameStatus).not.toBe('draw');
	});
});

describe('PlayWithBotStore legal turn tree (#164)', () => {
	let store: PlayWithBotStore;
	let mock: ReturnType<typeof createMockDiceChess>;

	beforeEach(() => {
		vi.useFakeTimers();
		vi.clearAllMocks();
		mock = createMockDiceChess();
		setDiceChessInstance(mock);
		store = new PlayWithBotStore();
	});

	afterEach(() => {
		store.endSession();
		resetDiceChessInstance();
		vi.useRealTimers();
	});

	it('restricts continuations based on the legal turn tree (reproduction position)', async () => {
		mock.applyMove.mockImplementation((dfen: string, orig?: string, dest?: string) => {
			if (orig === 'c2' && dest === 'c4') {
				return '8/8/8/2k5/2P5/1N6/8/K7 w - c3 0 1 PN';
			}
			if (orig === 'b3' && dest === 'c5') {
				return '8/8/8/2N5/2P5/8/8/K7 w - c3 0 1 P';
			}
			return dfen;
		});

		mock.getLegalTurnTree.mockReturnValue({
			c2c4: { b3c5: {} },
			c2c3: {},
		});

		const reproductionFen = '8/8/8/2k5/8/1N6/2P5/K7 w - - 0 1';
		store.customDfen = `${reproductionFen} NPP`;
		store.startNewGame('white', 'greedy');

		const rolled = store.rollDice();
		await vi.advanceTimersByTimeAsync(600);
		await rolled;

		expect(store.gameStatus).toBe('playing');
		expect(store.legalMovesDests.has('c2')).toBe(true);

		// White plays c2c4
		store.handleBoardMove('c2', 'c4');

		// In the tree for c2c4, only b3c5 is legal
		const knightDests = store.legalMovesDests.get('b3') ?? [];
		expect(knightDests).toContain('c5');
		expect(knightDests).not.toContain('d4');

		// Attempting an illegal continuation (b3d4) is refused
		store.handleBoardMove('b3', 'd4');
		expect(store.currentTurnRecord?.moves?.length).toBe(1);

		// Playing the legal continuation (b3c5) captures the king and completes the turn / victory
		store.handleBoardMove('b3', 'c5');
		expect(store.turnHistory.at(-1)?.moves?.length).toBe(2);
		expect(store.turnHistory.at(-1)?.moves?.[1].uci).toBe('b3c5');

		await vi.advanceTimersByTimeAsync(800); // victory dwell
		expect(store.gameStatus).toBe('victory');
	});
});

describe('PlayWithBotStore sound cues (#167)', () => {
	let store: PlayWithBotStore;
	let mock: ReturnType<typeof createMockDiceChess>;
	const cues = () => vi.mocked(playCue).mock.calls.map(([cue]) => cue);

	beforeEach(() => {
		vi.useFakeTimers();
		vi.mocked(playCue).mockClear();
		mock = createMockDiceChess();
		setDiceChessInstance(mock);
		store = new PlayWithBotStore();
		store.customDfen = `${START_FEN} PPP`;
		store.startNewGame('white', 'greedy');
	});

	afterEach(() => {
		store.endSession();
		resetDiceChessInstance();
		vi.useRealTimers();
	});

	async function roll() {
		const rolled = store.rollDice();
		await vi.advanceTimersByTimeAsync(600);
		await rolled;
	}

	it('sounds the roll as the dice start to spin, and each move as it is played', async () => {
		const rolled = store.rollDice();
		expect(cues()).toEqual(['dice_roll']);
		await vi.advanceTimersByTimeAsync(600);
		await rolled;

		store.handleBoardMove('e2', 'e4');
		expect(cues()).toEqual(['dice_roll', 'piece_move']);
	});

	it('sounds a roll with nothing to play once the dice have landed', async () => {
		mock.getLegalUciMoves.mockReturnValue([]);
		mock.getLegalTurnTree.mockReturnValue({});
		const rolled = store.rollDice();
		expect(cues()).not.toContain('no_move');
		await vi.advanceTimersByTimeAsync(600);
		await rolled;

		expect(store.gameStatus).toBe('bot_thinking');
		expect(cues()).toContain('no_move');
	});

	it('plays the losing jingle on a resignation', async () => {
		await roll();
		store.resignGame();

		expect(store.gameStatus).toBe('defeat');
		expect(cues().at(-1)).toBe('game_loss');
	});
});

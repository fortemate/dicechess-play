// src/lib/playWithBot/playWithBotStore.svelte.ts

import { logger } from '../utils/logger';
import {
	getPieceFromFen,
	deriveChessgroundDests,
	buildDfen,
	getDieValue,
} from '../../utils/fenUtils';
import * as DiceChessEngine from '@fortemate/dicechess-engine';
import type { PreparedRoll, RulesOptions } from '@fortemate/dicechess-engine';
import type { Key } from '@lichess-org/chessground/types';
import { walkMoveTree, type MoveTree } from '../moveTreeWalker';
import { toastStore } from '../toastStore.svelte';
import { m } from '#lib/paraglide/messages.js';
import {
	PlayWithBotBot,
	setBotDiceChessInstance,
	resetBotDiceChessInstance,
	type BotMove,
} from './playWithBotBot';
import { getPracticeBotRegistry } from './practiceBotRegistry';
import { authStore } from '../authStore.svelte';
import { playCue } from '../sound';
import { moveCue, resultCue } from '../soundCues';
import { ROLL_ANIMATION_MS, PASS_DWELL_MS } from '../timings';
import { lastMoveKeys } from '../lastMove';
import { supportsPracticeOpeningPawn } from '../bots';
import { castlingSide, consumeRookDie, dieStateFromValue } from '../live/turnReplay';
import {
	answerDrawOffer,
	armDrawOffer,
	completeTurn,
	DEFAULT_DRAW_RULES,
	disarmDrawOffer,
	initialDrawOfferState,
	isArmed,
	mayOffer,
	turnsUntilRightReturns,
	type DrawOfferState,
	type DrawRules,
} from '../draw/drawRules';

/** The two seats of a practice game, in this surface's own vocabulary. */
export type DrawSide = 'player' | 'bot';
export type PracticeLayout = 'classical' | 'chess960';

/** How long the bot dwells on a cube or draw decision before answering. */
const BOT_DECISION_MS = 1200;
const OPENING_PAWN_OPTIONS = { rollPolicy: 'opening-pawn' } as const;

let DiceChess = (DiceChessEngine as any).DiceChess;

/** Older engine bundles omit supportsChess960, so practice keeps their existing setup. */
export function supportsPracticeChess960(algorithm: string): boolean {
	const bots: { id: string; supportsChess960?: boolean }[] | undefined =
		DiceChess.getAvailableBots?.(DiceChess.builtInBotRegistry?.());
	return bots?.some((bot) => bot.id === algorithm && bot.supportsChess960 === true) ?? false;
}

function randomScharnaglNumber(): number {
	const sample = new Uint16Array(1);
	// 65,280 is the largest multiple of 960 within the range of a 16-bit sample.
	do {
		crypto.getRandomValues(sample);
	} while (sample[0] >= 65_280);
	return sample[0] % 960;
}

// Method to inject DiceChess instance for testing (exported for test use)
export function setDiceChessInstance(instance: any) {
	if (typeof window !== 'undefined') {
		(window as any)['__DiceChessInstance__'] = instance;
	}
	// Update the local reference
	DiceChess = instance;
	setBotDiceChessInstance(instance);
}

// Method to reset DiceChess instance for test isolation
export function resetDiceChessInstance() {
	if (typeof window !== 'undefined') {
		const win = window as any;
		if (win['__DiceChessOriginal__']) {
			// Restore original instance if available
			DiceChess = win['__DiceChessOriginal__'];
			win['__DiceChessInstance__'] = DiceChess;
		} else {
			// Fallback to fresh instance from engine
			DiceChess = (DiceChessEngine as any).DiceChess;
			win['__DiceChessInstance__'] = DiceChess;
		}
	}
	// Reset function doesn't need instance parameter
	// DiceChess is already set above
	resetBotDiceChessInstance();
}

import { botStatsStore } from '../botStatsStore.svelte';
import { preferencesStore } from '../preferencesStore.svelte';
import { chromeStore } from '../stores/chromeStore.svelte';
import {
	saveLocalGame,
	type DiceChessTurnHistory,
	type GameEndReason,
	type LocalGameRecord,
} from '../localGamesDB';
import type { Color, GameEventInputWire, GameRulesInputWire } from '../ingest/types';
import { PlayWithBotHistory, type BotMoveHistoryState } from './playWithBotHistory.svelte';
import { PlayWithBotDice, type DieState } from './playWithBotDice.svelte';

export type GameStatus =
	'idle' | 'rolling' | 'playing' | 'bot_thinking' | 'victory' | 'defeat' | 'draw';

// The player's side of each ending, for its jingle.
const OUTCOME = { victory: 'won', defeat: 'lost', draw: 'draw' } as const;

export function generateFallbackGameId(): string {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return crypto.randomUUID();
	}
	if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
		const array = new Uint32Array(2);
		crypto.getRandomValues(array);
		return `${Date.now()}-${array[0].toString(36)}-${array[1].toString(36)}`;
	}
	return `${Date.now()}-local`;
}

export class PlayWithBotStore {
	gameStatus = $state<GameStatus>('idle');
	gameEndReason = $state<GameEndReason | null>(null);
	// `currentBoardFen`/`activeColor`/`currentDice` are read-only getters (defined further down, once
	// the `history`/`dice` sub-objects exist), derived from either these live fields or a historyMap
	// entry depending on whether the user is browsing history (see `viewedIndex`). Game logic must
	// read the private live fields (or `this.dice.currentDice`) directly — never the public getters —
	// so scrubbing history can never affect move validation or feed the bot a stale position mid-turn.
	private liveBoardFen = $state<string>('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
	private liveActiveColor = $state<'w' | 'b'>('w');
	// null = tracking live; otherwise the historyMap index currently displayed.
	private viewedIndex = $state<number | null>(null);
	playerColor = $state<'w' | 'b'>('w');
	botAlgorithm = $state<string>('greedy');
	botColor = $derived((this.playerColor === 'w' ? 'b' : 'w') as 'w' | 'b');
	private turnTree = $state<MoveTree | null>(null);
	private turnMoves = $state<string[]>([]);
	pendingPromotion = $state<{
		orig: string;
		dest: string;
		color: 'w' | 'b';
		availablePieces: string[];
		dieIndex: number;
	} | null>(null);

	// ── Draw offers (ADR 006 §4.6, this repo #74) ────────────────────────────
	// The same lifecycle /live plays out against play-api, kept locally here and driven entirely
	// through the shared pure rules in `#lib/draw/drawRules.js`: arm at any time, delivery at the
	// armer's completed turn (a forced pass included), the responder answers at their pre-roll gate,
	// and the right to offer passes to the opponent on delivery.
	drawState = $state<DrawOfferState<DrawSide>>(initialDrawOfferState<DrawSide>());
	/** Configurable, as on the server: non-positive `reofferTurns` = the right never returns. */
	drawRules = $state<DrawRules>(DEFAULT_DRAW_RULES);

	// Time Control States
	timeLimit = $state<number | null>(null);
	// The human seat's external id, snapshotted when the game starts and deliberately NOT reactive.
	// `authStore.externalId` can change mid-game — the boot `refresh()` resolves asynchronously, so a
	// game begun while the session is still `loading` starts as `guest:<uuid>` and would silently
	// become `user:<uuid>` once the account arrives. Re-reading it per snapshot would leave one
	// persisted record carrying timer maps keyed by two different identities.
	private humanExternalId = '';
	timeBonus = $state<number | null>(0);
	whiteTimeLeft = $state<number>(0);
	blackTimeLeft = $state<number>(0);
	playerTimeLeft = $derived(this.playerColor === 'w' ? this.whiteTimeLeft : this.blackTimeLeft);
	botTimeLeft = $derived(this.playerColor === 'w' ? this.blackTimeLeft : this.whiteTimeLeft);

	// Game Bet and Mode States
	bet = $state<number>(0);
	baseBet = $state<number>(0);
	mode = $state<'classic' | 'x2'>('classic');
	cubeOwner = $state<'w' | 'b' | null>(null);
	activeDoubleOffer = $state<'player' | 'bot' | null>(null);
	insufficientFundsForfeit = $state<boolean>(false);
	doubleDeclined = $state<boolean>(false);
	events = $state<GameEventInputWire[]>([]);

	/**
	 * Append one cube event to the ingest event stream.
	 *
	 * `bank` is the stake key dicechess-observer — the other producer feeding the same analytics
	 * table — already writes on DOUBLE_* payloads; keep the vocabulary identical so one query
	 * reads both sources. Clocks stay NULL in an untimed game rather than reporting a bogus 0.
	 */
	private recordDoubleEvent(
		eventType: 'DOUBLE_OFFER' | 'DOUBLE_ACCEPT' | 'DOUBLE_DECLINE',
		actorColor: Color,
		stake: number,
		payloadExtra?: Record<string, unknown>,
	) {
		this.events.push({
			sequence_number: this.events.length + 1,
			turn_number: this.turnHistory.length + 1,
			event_type: eventType,
			actor_color: actorColor,
			clock_white_ms: this.timeLimit === null ? null : this.whiteTimeLeft,
			clock_black_ms: this.timeLimit === null ? null : this.blackTimeLeft,
			payload: { bank: stake, ...payloadExtra },
		});
	}

	// Training overrides
	customDfen = $state<string>('');
	parsedDfen = $derived.by(() => {
		const dfen = this.customDfen.trim();
		if (!dfen) return { fen: '', dice: '' };
		const parts = dfen.split(/\s+/);
		const lastPart = parts[parts.length - 1];
		if (parts.length >= 5 && /^[pnbrqkPNBRQK]{1,3}$/.test(lastPart)) {
			return {
				fen: parts.slice(0, -1).join(' '),
				dice: lastPart,
			};
		}
		if (parts.length >= 7) {
			return {
				fen: parts.slice(0, 6).join(' '),
				dice: parts[6],
			};
		}
		return {
			fen: dfen,
			dice: '',
		};
	});

	private timerIntervalId: any = null;
	private lastTickTimestamp: number = 0;

	// Composed History Engine
	history = new PlayWithBotHistory();

	// Composed Dice Engine
	dice = new PlayWithBotDice();

	// Composed Bot Engine
	bot = new PlayWithBotBot();

	currentBoardFen = $derived.by<string>(() => {
		if (this.viewedIndex !== null)
			return this.historyMap[String(this.viewedIndex)]?.fen ?? this.liveBoardFen;
		return this.liveBoardFen;
	});

	activeColor = $derived.by<'w' | 'b'>(() => {
		if (this.viewedIndex !== null)
			return this.historyMap[String(this.viewedIndex)]?.active_color ?? this.liveActiveColor;
		return this.liveActiveColor;
	});

	currentDice = $derived.by<DieState[]>(() => {
		const viewed = this.viewedIndex === null ? undefined : this.historyMap[this.viewedIndex];
		return viewed ? viewed.dices.map((die) => ({ ...die })) : this.displayDice();
	});

	/** [from, to] to highlight on the board — every move (own or bot's) writes its historyMap
	 * entry synchronously (see completeMoveLogic), so unlike the live store there's no separate
	 * "pending, not yet confirmed" state to prefer. */
	lastMove = $derived.by<Key[] | undefined>(() => {
		const entry =
			this.viewedIndex !== null
				? this.historyMap[String(this.viewedIndex)]
				: this.historyMap[String(this.maxMoveIndex)];
		return lastMoveKeys(entry);
	});

	isViewingHistory = $derived(this.viewedIndex !== null);

	currentMoveIndex = $derived(this.viewedIndex ?? this.maxMoveIndex);

	get maxMoveIndex() {
		return this.history.maxMoveIndex;
	}
	set maxMoveIndex(v) {
		this.history.maxMoveIndex = v;
	}

	get historyMap() {
		return this.history.historyMap;
	}
	set historyMap(v) {
		this.history.historyMap = v;
	}

	get turnHistory() {
		return this.history.turnHistory;
	}
	set turnHistory(v) {
		this.history.turnHistory = v;
	}

	get currentTurnRecord() {
		return this.history.currentTurnRecord;
	}
	set currentTurnRecord(v) {
		this.history.currentTurnRecord = v;
	}

	get historyBlocks() {
		return this.history.historyBlocks;
	}

	get isAnimatingRoll() {
		return this.dice.isAnimatingRoll;
	}
	set isAnimatingRoll(v) {
		this.dice.isAnimatingRoll = v;
	}

	get availableDiceValues() {
		return this.dice.availableDiceValues;
	}

	startTime = $state<string>('');
	openingPawn = $state(false);
	layout = $state<PracticeLayout>('classical');
	scharnaglNumber = $state<number | undefined>(undefined);

	private readonly initialFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
	private gameStartFen = this.initialFen;

	private get rulesOptions(): RulesOptions | undefined {
		if (this.layout === 'chess960') {
			return { layout: this.layout, rollPolicy: this.openingPawn ? 'opening-pawn' : 'standard' };
		}
		return this.openingPawn ? OPENING_PAWN_OPTIONS : undefined;
	}

	private get botRules(): RulesOptions | undefined {
		return this.layout === 'chess960' ? this.rulesOptions : undefined;
	}

	private get botDecisionOptions() {
		return { algorithm: this.botAlgorithm, ...(this.botRules && { rules: this.botRules }) };
	}

	constructor() {
		this.bot.initializeWorker();
	}

	/** Start a new local game against the bot */
	startNewGame(
		colorPref: 'white' | 'black' | 'random' = 'white',
		algo: string = 'greedy',
		openingPawn = false,
		layout: PracticeLayout = 'classical',
	) {
		this.botAlgorithm = algo;
		this.openingPawn = openingPawn && supportsPracticeOpeningPawn(algo);
		this.gameEndReason = null;
		this.stopTimer();

		// Reset draw & resign states
		this.drawState = initialDrawOfferState<DrawSide>();
		this.activeDoubleOffer = null;
		this.cubeOwner = null;
		this.insufficientFundsForfeit = false;
		this.doubleDeclined = false;
		this.turnTree = null;
		this.turnMoves = [];
		this.pendingPromotion = null;
		// A session change mid roll-animation leaves this stuck true otherwise, permanently
		// blocking canUserRoll/canUserDouble in the next game.
		this.isAnimatingRoll = false;

		if (colorPref === 'random') {
			this.playerColor = Math.random() < 0.5 ? 'w' : 'b';
		} else {
			this.playerColor = colorPref === 'white' ? 'w' : 'b';
		}

		this.viewedIndex = null;
		const startFen = this.selectStartingPosition(layout);
		this.gameStartFen = startFen;
		this.liveBoardFen = startFen;
		const activeColorToken = startFen.split(/\s+/)[1];
		this.liveActiveColor = activeColorToken === 'b' ? 'b' : 'w';
		this.dice.currentDice = [];
		this.startTime = new Date().toISOString();

		// Initialize the history engine
		this.history.initializeNewGame(startFen);

		// Setup Time Limits
		this.timeLimit = preferencesStore.timeLimit;
		this.timeBonus = preferencesStore.timeBonus;
		// Fix the human identity for the whole game — see the field's declaration for why.
		this.humanExternalId = authStore.externalId;
		this.events = [];
		// For now in dicechess-play, games are played without stakes (always 0 bet).
		// In the future, stakes might be introduced for registered users.
		this.bet = 0;
		this.baseBet = 0;
		this.mode = 'classic';

		if (this.bet > 0) {
			if (authStore.user && authStore.user.balance < this.bet) {
				toastStore.error(
					m.game_toast_insufficient_balance({
						balance: String(authStore.user.balance),
						bet: String(this.bet),
					}),
				);
				this.gameStatus = 'idle';
				return;
			}
			authStore.adjustBalance(-this.bet);
		}

		this.initializeClocks();

		if (this.liveActiveColor === this.botColor) {
			this.gameStatus = 'bot_thinking';
			setTimeout(() => {
				void this.botTurn();
			}, 500);
		} else {
			this.gameStatus = 'rolling';
			this.tryAutoRoll();
		}
	}

	private selectStartingPosition(layout: PracticeLayout): string {
		this.layout = 'classical';
		this.scharnaglNumber = undefined;
		if (layout === 'chess960' && supportsPracticeChess960(this.botAlgorithm)) {
			const number = randomScharnaglNumber();
			const dfen = DiceChessEngine.chess960StartingDfen(number);
			if (dfen) {
				this.layout = 'chess960';
				this.scharnaglNumber = number;
				return dfen.trim().split(/\s+/).slice(0, 6).join(' ');
			}
		}
		return this.openingPawn ? this.initialFen : this.parsedDfen.fen || this.initialFen;
	}

	private initializeClocks() {
		const initialTimeMs = (this.timeLimit ?? 0) * 60 * 1000;
		this.whiteTimeLeft = initialTimeMs;
		this.blackTimeLeft = initialTimeMs;
		if (this.timeLimit !== null) this.startTimer();
	}

	private tryAutoRoll() {
		if (preferencesStore.autoRollDice && this.mode !== 'x2') {
			setTimeout(() => {
				if (preferencesStore.autoRollDice && this.mode !== 'x2' && this.canUserRoll) {
					void this.rollDice();
				}
			}, 500);
		}
	}

	startTimer() {
		if (this.timeLimit === null) return;
		this.stopTimer();
		this.lastTickTimestamp = Date.now();
		this.timerIntervalId = setInterval(() => {
			// Pause only for an overlay that blocks the board mid-turn. A pending draw offer is NOT one
			// of them: the responder's clock runs while they decide, exactly as it does on /live, and
			// that is what makes declining the honest cheap answer instead of a way to buy time.
			if (this.pendingPromotion !== null) {
				this.lastTickTimestamp = Date.now();
				return;
			}

			const now = Date.now();
			const delta = now - this.lastTickTimestamp;
			this.lastTickTimestamp = now;

			if (this.liveActiveColor === 'w') {
				this.whiteTimeLeft = Math.max(0, this.whiteTimeLeft - delta);
				if (this.whiteTimeLeft === 0) {
					this.handleTimeout('w');
				}
			} else {
				this.blackTimeLeft = Math.max(0, this.blackTimeLeft - delta);
				if (this.blackTimeLeft === 0) {
					this.handleTimeout('b');
				}
			}
		}, 100);
	}

	stopTimer() {
		if (this.timerIntervalId) {
			clearInterval(this.timerIntervalId);
			this.timerIntervalId = null;
		}
	}

	private checkTimeout(): boolean {
		if (this.timeLimit === null) return false;

		const currentTime = this.liveActiveColor === 'w' ? this.whiteTimeLeft : this.blackTimeLeft;
		if (currentTime <= 0) {
			this.handleTimeout(this.liveActiveColor);
			return true;
		}
		return false;
	}

	private handleTimeout(color: 'w' | 'b') {
		// Guard clause: prevent double invocation if already in terminal state
		if (['victory', 'defeat', 'draw'].includes(this.gameStatus)) {
			return;
		}

		this.stopTimer();

		this.gameEndReason = 'timeout';
		// If the timed out color is the player's color, player loses
		// If the timed out color is the bot's color, player wins
		const playerTimedOut = color === this.playerColor;

		if (playerTimedOut) {
			this.finish('defeat');
			botStatsStore.recordResult(this.botAlgorithm, 'loss');
			toastStore.error(m.game_toast_defeat_timeout());
		} else {
			this.finish('victory');
			botStatsStore.recordResult(this.botAlgorithm, 'win');
			toastStore.success(m.game_toast_victory_timeout());
		}

		if (this.currentTurnRecord) {
			this.currentTurnRecord.end_dfen = this.liveBoardFen;
			this.turnHistory.push(this.currentTurnRecord as DiceChessTurnHistory);
			this.currentTurnRecord = null;
		}

		// Result is white-POV (1 = White won, -1 = Black won), like every other end path: the
		// timed-out color loses. The old player-POV value inverted records whenever the player
		// was Black — and with stakes it paid the player who lost on time.
		void this.saveGameRecord(color === 'w' ? -1 : 1);
	}

	private getInitialDice(activeColor: 'w' | 'b'): DieState[] {
		const diceChars = this.parsedDfen.dice
			.toUpperCase()
			.replace(/[^PNBRQK]/g, '')
			.slice(0, 3);
		const rolled: DieState[] = diceChars.split('').map((char) => {
			let val = char.toLowerCase();
			if (activeColor === 'w') {
				val = val.toUpperCase();
			}
			return {
				value: val,
				allowed: true,
				used: false,
			};
		});
		const randomSource = this.dice.generateRandomDice(activeColor);
		let i = 0;
		while (rolled.length < 3) {
			rolled.push(randomSource[i++]);
		}
		return rolled;
	}

	private rollForActiveSide(): DieState[] | undefined {
		const color = this.liveActiveColor;
		const rules = this.rulesOptions;
		if (!rules) {
			return this.parsedDfen.dice && this.history.maxMoveIndex === 0
				? this.getInitialDice(color)
				: this.dice.generateRandomDice(color);
		}

		// A configured practice game starts with White. A forced pass is recorded as a turn too.
		const firstTurn = this.turnHistory.length < 2;
		const count = DiceChess.requiredRandomDice(firstTurn, rules);
		const randomFaces = this.dice.generateRandomDice(color, count).map(getDieValue);
		const roll: PreparedRoll | undefined = DiceChess.prepareRoll(randomFaces, firstTurn, rules);
		if (roll?.kind !== 'pool') {
			logger.error('Engine rejected the configured practice roll');
			toastStore.error(m.game_toast_turn_transition_failed());
			this.endSession();
			return undefined;
		}
		return roll.dice.map((die) => dieStateFromValue(die, color));
	}

	endSession() {
		this.stopTimer();
		this.gameStatus = 'idle';
		this.openingPawn = false;
		this.layout = 'classical';
		this.scharnaglNumber = undefined;
		this.dice.currentDice = [];
		this.liveBoardFen = this.initialFen;
		this.viewedIndex = null;
		this.turnTree = null;
		this.turnMoves = [];
		this.history.clear();

		// Reset draw states on session end
		this.drawState = initialDrawOfferState<DrawSide>();

		// Reset doubling and roll-animation state too — a stale offer or a stuck animation flag
		// would leak into (and block) the next session.
		this.activeDoubleOffer = null;
		this.cubeOwner = null;
		this.doubleDeclined = false;
		this.insufficientFundsForfeit = false;
		this.isAnimatingRoll = false;
		this.events = [];

		this.bot.terminateWorker();
	}

	/** Whether the game is still being played — no terminal screen, no idle session. Guards the
	 * async offer flows against restarting the clock on a finished game. */
	private get isGameLive(): boolean {
		return !['idle', 'victory', 'defeat', 'draw'].includes(this.gameStatus);
	}

	/** The delivered offer awaiting an answer, if any — `null` while nothing is in flight. */
	activeDrawOffer = $derived<DrawSide | null>(this.drawState.pending?.by ?? null);

	/** The player's standing offer: armed, silent, and not yet delivered to the bot. */
	isDrawOfferArmed = $derived(isArmed(this.drawState, 'player'));

	/**
	 * Whether the player may arm an offer right now. Phase-independent, exactly as in /live: arming
	 * during the bot's turn is what lets an offer ride out on a forced pass, and it reaches the bot
	 * no earlier either way.
	 */
	canArmDrawOffer = $derived(this.isGameLive && mayOffer(this.drawState, 'player', this.drawRules));

	/** Own turns left before the player may offer again; null where the right never returns. */
	drawTurnsUntilAvailable = $derived(
		turnsUntilRightReturns(this.drawState, 'player', this.drawRules),
	);

	/** What the ½ control shows — the same five states as the live page's control. */
	drawOfferControlState = $derived.by<'hidden' | 'pending' | 'forbidden' | 'armed' | 'idle'>(() => {
		if (!this.isGameLive) return 'hidden';
		if (this.isPreRollResponder) return 'hidden'; // the gate owns the decision
		if (this.activeDrawOffer === 'player') return 'pending';
		if (!mayOffer(this.drawState, 'player', this.drawRules)) return 'forbidden';
		return this.isDrawOfferArmed ? 'armed' : 'idle';
	});

	/** True while an offer sits in the dice panel's slot — as the gate card, or as withheld dice. */
	isPreRollGateActive = $derived(
		this.activeDrawOffer !== null && this.dice.currentDice.length === 0 && this.isGameLive,
	);

	/** True when the player is the one being asked, before their own dice are revealed. */
	isPreRollResponder = $derived(
		this.activeDrawOffer === 'bot' &&
			this.liveActiveColor === this.playerColor &&
			this.dice.currentDice.length === 0 &&
			this.isGameLive,
	);

	/** Roll 3 random dice for Human */
	canUserRoll = $derived(
		this.gameStatus === 'rolling' &&
			this.liveActiveColor === this.playerColor &&
			!this.isAnimatingRoll &&
			this.activeDrawOffer === null &&
			this.activeDoubleOffer === null,
	);

	canUserDouble = $derived(
		this.mode === 'x2' &&
			this.gameStatus === 'rolling' &&
			this.liveActiveColor === this.playerColor &&
			!this.isAnimatingRoll &&
			(this.cubeOwner === null || this.cubeOwner === this.playerColor) &&
			this.bet < this.baseBet * 64 &&
			this.activeDrawOffer === null &&
			this.activeDoubleOffer === null &&
			// isAuthenticated, not `user !== null`: the user getter always returns the guest stub.
			authStore.isAuthenticated &&
			authStore.user.balance >= this.bet,
	);

	private computeLegalTurnTree(dfen: string): { tree: MoveTree | null; hasLegalMoves: boolean } {
		try {
			if (typeof DiceChess?.getLegalTurnTree === 'function') {
				const tree = DiceChess.getLegalTurnTree(dfen, this.rulesOptions);
				return { tree, hasLegalMoves: tree ? Object.keys(tree).length > 0 : false };
			}
		} catch (e) {
			logger.error('Error calculating legal turn tree for initial roll', e as Error);
		}
		// The first-move API only supports classical positions.
		if (this.layout === 'chess960') return { tree: null, hasLegalMoves: false };
		try {
			const uciMoves = DiceChess?.getLegalUciMoves?.(dfen) || [];
			return { tree: null, hasLegalMoves: uciMoves.length > 0 };
		} catch {
			return { tree: null, hasLegalMoves: false };
		}
	}

	private displayDice(): DieState[] {
		const dice = this.dice.currentDice.map((die) => ({ ...die }));
		if (this.layout !== 'chess960' || !this.currentTurnRecord?.start_dfen) return dice;
		const { start_dfen, moves } = this.currentTurnRecord;
		const playable: string | undefined = DiceChess.getPlayableDice(
			start_dfen,
			moves?.map(({ uci }) => uci),
			this.rulesOptions,
		);
		if (typeof playable !== 'string') return dice;
		const remaining = Array.from(playable.toLowerCase());
		for (const die of dice) {
			if (die.used) continue;
			const index = remaining.indexOf(die.value.toLowerCase());
			die.allowed = index !== -1;
			if (index !== -1) remaining.splice(index, 1);
		}
		return dice;
	}

	private recordRollInHistory(): void {
		if (
			this.maxMoveIndex === 0 &&
			this.historyMap['0'] &&
			this.historyMap['0'].dices?.length === 0
		) {
			this.updateStateInHistory({
				dices: this.displayDice(),
			});
		} else {
			const rollIndex = this.maxMoveIndex + 1;
			const rollState: BotMoveHistoryState = {
				fen: this.liveBoardFen,
				active_color: this.playerColor,
				dices: this.displayDice(),
				gameMoveHistoryMove: null,
				leftTime: this.getLeftTimeMap(),
			};
			this.historyMap[String(rollIndex)] = rollState;
			this.maxMoveIndex = rollIndex;
		}
	}

	private handleUserNoLegalMoves(gameId: string): void {
		playCue('no_move'); // after the roll's spin: the dice have landed
		toastStore.info(m.game_toast_no_legal_moves_forfeited());
		this.gameStatus = 'bot_thinking';
		if (this.toggleActiveColorInFen()) {
			this.updateStateInHistory({ fen: this.liveBoardFen });
			// The forced pass that motivates the standing flag: nothing was played this turn, but
			// the turn is over, so an armed offer goes out with it.
			this.completeTurnForDraw('player');
			setTimeout(() => {
				if (this.startTime !== gameId) return; // session ended/restarted during the dwell
				this.liveActiveColor = this.botColor;
				void this.botTurn();
			}, PASS_DWELL_MS);
		} else {
			toastStore.error(m.game_toast_turn_transition_failed());
			this.endSession();
		}
	}

	async rollDice() {
		if (!this.canUserRoll) return;

		this.isAnimatingRoll = true;
		playCue('dice_roll');

		const rolled = this.rollForActiveSide();
		if (!rolled) return;

		const gameId = this.startTime;
		this.dice.currentDice = rolled;
		await new Promise((resolve) => setTimeout(resolve, ROLL_ANIMATION_MS));
		if (this.startTime !== gameId) return;
		this.isAnimatingRoll = false;

		if (this.gameStatus !== 'rolling' || this.liveActiveColor !== this.playerColor) return;

		const allVals = rolled.map((d) => getDieValue(d));
		const dfen = buildDfen(this.liveBoardFen, allVals, this.liveActiveColor);
		this.turnMoves = [];
		const { tree, hasLegalMoves } = this.computeLegalTurnTree(dfen);
		this.turnTree = tree;

		this.dice.currentDice = rolled;

		this.currentTurnRecord = {
			turn_number: this.turnHistory.length + 1,
			active_color: this.playerColor === 'w' ? 'WHITE' : 'BLACK',
			start_dfen: buildDfen(this.liveBoardFen, allVals, this.playerColor),
			moves: [],
		};

		this.recordRollInHistory();

		if (!hasLegalMoves) {
			this.handleUserNoLegalMoves(gameId);
		} else {
			this.gameStatus = 'playing';
		}
	}

	/** Cached legal moves for Chessground board — recomputed eagerly after state mutations */
	legalMovesDests = $derived.by<Map<Key, Key[]>>(() => {
		if (this.isViewingHistory) return new Map();
		if (
			this.gameStatus !== 'playing' ||
			this.liveActiveColor !== this.playerColor ||
			this.activeDrawOffer !== null ||
			(this.layout === 'chess960' && this.turnTree === null)
		) {
			return new Map();
		}

		const availableDice = this.availableDiceValues;

		if (availableDice.length === 0) {
			return new Map();
		}

		if (this.turnTree !== null) {
			return walkMoveTree(this.turnTree, this.turnMoves).dests;
		}

		try {
			const fullFen = this.liveBoardFen;
			const uciMoves =
				DiceChess.getLegalUciMoves(buildDfen(fullFen, availableDice, this.liveActiveColor)) || [];
			return deriveChessgroundDests(uciMoves);
		} catch (e) {
			logger.error('Error calculating legal moves', e as Error);
			return new Map();
		}
	});

	private determineAvailablePromotions(orig: string, dest: string, dieIndex: number): string[] {
		if (this.turnTree !== null) {
			const promos = walkMoveTree(this.turnTree, this.turnMoves).getPromotions(orig, dest);
			if (promos.length > 0) return promos;
		}
		if (this.layout === 'chess960') return [];
		const availableDice = this.dice.currentDice
			.filter((d, i) => d.allowed && (!d.used || i === dieIndex))
			.map((d) => getDieValue(d));
		try {
			if (typeof DiceChess?.getLegalUciMoves === 'function') {
				const legalMoves: string[] =
					DiceChess.getLegalUciMoves(
						buildDfen(this.liveBoardFen, availableDice, this.liveActiveColor),
					) || [];
				const movePrefix = orig + dest;
				const apiPromos = legalMoves
					.filter((m) => m.startsWith(movePrefix) && m.length === 5)
					.map((m) => m[4].toLowerCase());

				if (apiPromos.length > 0) {
					// eslint-disable-next-line svelte/prefer-svelte-reactivity
					return Array.from(new Set(apiPromos));
				}
			}
		} catch (e) {
			logger.error('Error getting promotions from legal moves', e as Error);
		}
		return ['q', 'r', 'b', 'n'];
	}

	/** Human Move Handler */
	handleBoardMove(orig: string, dest: string, _fenAfterMove?: string) {
		if (this.isViewingHistory) return;
		if (this.gameStatus !== 'playing' || this.liveActiveColor !== this.playerColor) return;

		const dests = this.legalMovesDests.get(orig as Key);
		if (!dests?.includes(dest as Key)) return;

		const piece = getPieceFromFen(this.liveBoardFen, orig);
		if (!piece) return;

		const dieVal = getDieValue(piece);
		const dieIndex = this.dice.currentDice.findIndex(
			(d) => d.allowed && !d.used && getDieValue(d) === dieVal,
		);

		if (dieIndex === -1) {
			logger.error(`Could not find a valid matching die for piece ${piece}`);
			return;
		}

		this.dice.markUsed(dieIndex);

		// Handle Pawn Promotion
		const isPawn = piece.toLowerCase() === 'p';
		const isPromotion = isPawn && (dest[1] === '8' || dest[1] === '1');

		if (isPromotion) {
			// Capturing the King on the last rank is NOT a promotion: the game ends immediately, so
			// the engine emits a plain capture with no promotion variants — no popup, and no suffix
			// on the recorded UCI. A suffix here survives locally (`applyMove` ignores it) but makes
			// the analytics replay reject the whole game, which quarantines it forever (#177).
			const targetPiece = getPieceFromFen(this.liveBoardFen, dest);
			if (targetPiece?.toLowerCase() === 'k') {
				this.completeMoveLogic(orig, dest, undefined, dieIndex);
				return;
			}

			const availablePieces = this.determineAvailablePromotions(orig, dest, dieIndex);
			this.pendingPromotion = { orig, dest, color: this.playerColor, availablePieces, dieIndex };
			return;
		}

		this.completeMoveLogic(orig, dest, undefined, dieIndex);
	}

	cancelPromotion() {
		if (!this.pendingPromotion) return;
		this.dice.revertUse(this.pendingPromotion.dieIndex);
		this.pendingPromotion = null;

		// Force a board redraw by slightly mutating the FEN or relying on a redraw signal
		// to snap the piece back to its original square.
		const currentFen = this.liveBoardFen;
		this.liveBoardFen = '';
		setTimeout(() => {
			this.liveBoardFen = currentFen;
		}, 0);
	}

	completePromotion(piece: string) {
		if (!this.pendingPromotion) return;
		const { orig, dest, dieIndex } = this.pendingPromotion;
		this.pendingPromotion = null;
		this.completeMoveLogic(orig, dest, piece, dieIndex);
	}

	private completeMoveLogic(
		orig: string,
		dest: string,
		promotionStr: string | undefined,
		dieIndex: number,
	) {
		const oldBoardFen = this.liveBoardFen;
		const availableDice = this.dice.currentDice
			.filter((d, i) => d.allowed && (!d.used || i === dieIndex))
			.map((d) => getDieValue(d));
		const nextBoardFenRaw = DiceChess.applyMove(
			buildDfen(this.liveBoardFen, availableDice, this.liveActiveColor),
			orig,
			dest,
			promotionStr,
			this.rulesOptions,
		);
		if (!nextBoardFenRaw) {
			logger.error(`Engine rejected move ${orig}-${dest}`);
			this.dice.revertUse(dieIndex); // Revert die usage
			return;
		}

		// The engine's applyMove now naturally preserves the active color and fullmove.
		// We just drop the 7th field (dice pool) if it exists, as the UI tracks dice independently.
		const nextBoardFen = nextBoardFenRaw.split(/\s+/).slice(0, 6).join(' ');

		this.liveBoardFen = nextBoardFen;
		const uci = orig + dest + (promotionStr || '');
		const castle = castlingSide(oldBoardFen, orig, dest, this.layout);
		playCue(castle ? 'castle' : moveCue(oldBoardFen, uci));
		if (castle) consumeRookDie(this.dice.currentDice);
		const pieceChar = getPieceFromFen(oldBoardFen, orig);

		if (this.currentTurnRecord) {
			this.currentTurnRecord.moves?.push({
				uci,
				piece: pieceChar?.toUpperCase() || '',
				is_capture: !castle && getPieceFromFen(oldBoardFen, dest) !== null,
				fen_after: nextBoardFen,
			});
		}
		this.turnMoves.push(uci);

		const destPiece = getPieceFromFen(oldBoardFen, dest);
		const isVictory = destPiece?.toLowerCase() === 'k';

		const moveIndex = this.maxMoveIndex + 1;

		const newState: BotMoveHistoryState = {
			fen: nextBoardFen,
			active_color: this.playerColor,
			dices: this.displayDice(),
			gameMoveHistoryMove: {
				from: orig,
				to: dest,
				promotion: 'NONE',
				...(this.layout === 'chess960' && castle ? { castle } : {}),
			},
			leftTime: this.getLeftTimeMap(),
		};

		this.historyMap[String(moveIndex)] = newState;

		this.maxMoveIndex = moveIndex;

		if (isVictory) {
			this.turnTree = null;
			this.turnMoves = [];
			this.stopTimer();
			this.gameEndReason = 'mate';
			if (this.currentTurnRecord) {
				this.currentTurnRecord.end_dfen = this.liveBoardFen;
				this.turnHistory.push(this.currentTurnRecord as DiceChessTurnHistory);
				this.currentTurnRecord = null;
			}
			const gameId = this.startTime;
			setTimeout(() => {
				// Resign/new-game inside the dwell already settled (or replaced) this game; firing
				// anyway would record it twice or stamp the fresh game with the old ending.
				if (this.startTime !== gameId || this.gameStatus !== 'playing') return;
				this.finish('victory');
				botStatsStore.recordResult(this.botAlgorithm, 'win');
				toastStore.success(m.game_toast_victory_king_captured());
				void this.saveGameRecord(this.playerColor === 'w' ? 1 : -1);
			}, 800);
			return;
		}

		const hasRemainingMoves =
			this.turnTree !== null
				? !walkMoveTree(this.turnTree, this.turnMoves).isComplete
				: this.legalMovesDests.size > 0;

		if (!hasRemainingMoves) {
			this.turnTree = null;
			this.turnMoves = [];
			this.gameStatus = 'bot_thinking';
			if (this.toggleActiveColorInFen()) {
				this.updateStateInHistory({ fen: this.liveBoardFen });
				this.completeTurnForDraw('player');

				const gameId = this.startTime;
				setTimeout(() => {
					if (this.startTime !== gameId || this.gameStatus !== 'bot_thinking') return;
					this.liveActiveColor = this.botColor;
					void this.botTurn();
				}, 800);
			} else {
				toastStore.error(m.game_toast_turn_transition_failed());
				this.endSession();
			}
		}
	}

	private checkBotDoubling(bypassDoubleCheck: boolean): boolean {
		if (
			bypassDoubleCheck ||
			this.mode !== 'x2' ||
			(this.cubeOwner !== null && this.cubeOwner !== this.botColor) ||
			this.bet >= this.baseBet * 64
		) {
			return false;
		}

		const currentDfen = buildDfen(this.liveBoardFen, [], this.botColor);
		let botWantsToDouble = false;
		try {
			if (typeof DiceChess?.shouldBotOfferDouble === 'function') {
				botWantsToDouble = DiceChess.shouldBotOfferDouble(
					currentDfen,
					this.bet,
					this.botDecisionOptions,
					getPracticeBotRegistry(DiceChess),
				);
			}
		} catch (e) {
			logger.error('Error checking bot offer double', e as Error);
		}

		if (!botWantsToDouble) return false;

		const proposedBet = 2 * this.bet;
		this.recordDoubleEvent('DOUBLE_OFFER', this.botColor, proposedBet);
		if (authStore.user && authStore.user.balance < this.bet) {
			// Not a cube decision: the client forfeits because the player cannot cover the
			// increment, and the player never saw the offer. Tag the event so analytics can
			// keep it out of decline-rate and cube-quality stats.
			this.recordDoubleEvent('DOUBLE_DECLINE', this.playerColor, proposedBet, {
				reason: 'insufficient_funds',
			});
			this.triggerInsufficientFundsForfeit();
		} else {
			this.activeDoubleOffer = 'bot';
			this.stopTimer();
		}
		return true;
	}

	private checkBotDrawOffer(): void {
		if (!mayOffer(this.drawState, 'bot', this.drawRules) || isArmed(this.drawState, 'bot')) {
			return;
		}
		const currentDfen = buildDfen(this.liveBoardFen, [], this.botColor);
		try {
			const wantsDraw =
				typeof DiceChess?.shouldBotOfferDraw === 'function'
					? DiceChess.shouldBotOfferDraw(
							currentDfen,
							this.botDecisionOptions,
							getPracticeBotRegistry(DiceChess),
						)
					: false;
			if (wantsDraw) {
				this.drawState = armDrawOffer(this.drawState, 'bot', this.drawRules).state;
			}
		} catch (e) {
			logger.error('Error checking bot draw offer', e as Error);
		}
	}

	private async rollBotDice(gameId: string): Promise<boolean> {
		playCue('dice_roll');
		this.isAnimatingRoll = true;

		const rolled = this.rollForActiveSide();
		if (!rolled) return false;

		this.dice.currentDice = rolled;
		await new Promise((resolve) => setTimeout(resolve, ROLL_ANIMATION_MS));
		if (this.startTime !== gameId) return false;
		this.isAnimatingRoll = false;

		// Ensure timer is running after dice animation
		this.startTimer();

		if (this.liveActiveColor === this.playerColor) return false;

		const allVals = rolled.map((d) => getDieValue(d));
		const dfen = buildDfen(this.liveBoardFen, allVals, this.liveActiveColor);
		const botHasMoves = this.botHasLegalMoves(dfen);

		this.dice.currentDice = rolled;

		this.currentTurnRecord = {
			turn_number: this.turnHistory.length + 1,
			active_color: this.botColor === 'w' ? 'WHITE' : 'BLACK',
			start_dfen: dfen,
			moves: [],
		};

		const rollIndex = this.maxMoveIndex + 1;
		const rollState: BotMoveHistoryState = {
			fen: this.liveBoardFen,
			active_color: this.botColor,
			dices: this.displayDice(),
			gameMoveHistoryMove: null,
			leftTime: this.getLeftTimeMap(),
		};

		this.historyMap[String(rollIndex)] = rollState;
		this.maxMoveIndex = rollIndex;

		if (!botHasMoves) {
			playCue('no_move');
			toastStore.info(m.game_toast_bot_no_legal_moves_forfeited());
			await new Promise((resolve) => setTimeout(resolve, PASS_DWELL_MS));
			if (this.startTime !== gameId) return false; // session ended/restarted during the dwell
			this.gameStatus = 'rolling';
			if (this.toggleActiveColorInFen()) {
				this.liveActiveColor = this.playerColor;
				this.updateStateInHistory({ fen: this.liveBoardFen });
				this.dice.currentDice = [];
				// A forfeited turn is a completed turn: this is the pass an armed offer rides out on.
				this.completeTurnForDraw('bot');
				this.tryAutoRoll();
			} else {
				toastStore.error(m.game_toast_turn_transition_failed());
				this.endSession();
			}
			return false;
		}
		return true;
	}

	private botHasLegalMoves(dfen: string): boolean {
		if (this.layout === 'chess960') return this.computeLegalTurnTree(dfen).hasLegalMoves;
		try {
			return (DiceChess.getLegalUciMoves(dfen) || []).length > 0;
		} catch (e) {
			logger.error('Error calculating Bot legal moves for initial roll', e as Error);
			return false;
		}
	}

	private async fetchBotMovesWithTimeout(): Promise<BotMove[] | null> {
		const availableDice = this.availableDiceValues;
		if (availableDice.length === 0) return null;

		const clock =
			this.timeLimit !== null
				? { remainingMs: this.botTimeLeft, incrementMs: (this.timeBonus ?? 0) * 1000 }
				: undefined;
		const botMovePromise = this.bot.selectBestMove(
			this.liveBoardFen,
			availableDice,
			this.botAlgorithm,
			clock,
			this.botRules,
		);

		let checkInterval: ReturnType<typeof setInterval> | null = null;
		let statusCheckInterval: ReturnType<typeof setInterval> | null = null;

		const timeoutCheckPromise = new Promise<never>((_, reject) => {
			checkInterval = setInterval(() => {
				if (this.checkTimeout()) {
					if (checkInterval) clearInterval(checkInterval);
					if (statusCheckInterval) clearInterval(statusCheckInterval);
					reject(new Error('Timeout during bot thinking'));
				}
			}, 500);

			statusCheckInterval = setInterval(() => {
				if (this.gameStatus !== 'bot_thinking') {
					if (checkInterval) clearInterval(checkInterval);
					if (statusCheckInterval) clearInterval(statusCheckInterval);
					reject(new Error('Game status changed'));
				}
			}, 100);
		});

		try {
			return await Promise.race([botMovePromise, timeoutCheckPromise]);
		} catch (e) {
			logger.info('Bot turn aborted:', (e as Error).message);
			return null;
		} finally {
			if (checkInterval) clearInterval(checkInterval);
			if (statusCheckInterval) clearInterval(statusCheckInterval);
		}
	}

	private async executeSingleBotMove(
		move: BotMove,
		gameId: string,
	): Promise<'stop' | 'king_captured' | 'continue'> {
		await new Promise((resolve) => setTimeout(resolve, 1000));
		if (
			this.startTime !== gameId ||
			(this.gameStatus as GameStatus) === 'defeat' ||
			(this.gameStatus as GameStatus) === 'victory'
		) {
			return 'stop';
		}

		if (this.checkTimeout()) return 'stop';

		const movingPiece = getPieceFromFen(this.liveBoardFen, move.from);
		if (!movingPiece) return 'continue';

		const dieVal = getDieValue(movingPiece);
		const botDieIndex = this.dice.currentDice.findIndex(
			(d) => d.allowed && !d.used && getDieValue(d) === dieVal,
		);

		if (botDieIndex !== -1) {
			this.dice.markUsed(botDieIndex);
		}

		const prevBoard = this.liveBoardFen;
		const dfenBefore = buildDfen(
			this.liveBoardFen,
			this.dice.currentDice
				.filter((d, i) => d.allowed && (!d.used || i === botDieIndex))
				.map((d) => getDieValue(d)),
			this.liveActiveColor,
		);
		const nextBoardFenRaw = DiceChess.applyMove(
			dfenBefore,
			move.from,
			move.to,
			move.promotion || undefined,
			this.rulesOptions,
		);
		if (!nextBoardFenRaw) {
			logger.error(`Engine rejected bot move ${move.from}-${move.to}`);
			if (botDieIndex !== -1) {
				this.dice.revertUse(botDieIndex);
			}
			return 'stop';
		}

		const nextBoardFen = nextBoardFenRaw.split(/\s+/).slice(0, 6).join(' ');
		this.liveBoardFen = nextBoardFen;
		const uci = move.from + move.to + (move.promotion || '');
		const castle = castlingSide(prevBoard, move.from, move.to, this.layout);
		playCue(castle ? 'castle' : moveCue(prevBoard, uci));
		if (castle) consumeRookDie(this.dice.currentDice);

		if (this.currentTurnRecord) {
			this.currentTurnRecord.moves?.push({
				uci,
				piece: movingPiece.toUpperCase(),
				is_capture: !castle && getPieceFromFen(prevBoard, move.to) !== null,
				fen_after: nextBoardFen,
			});
		}

		const destPiece = getPieceFromFen(prevBoard, move.to);
		const isKingCaptured = destPiece?.toLowerCase() === 'k';

		const moveIndex = this.maxMoveIndex + 1;
		const newState: BotMoveHistoryState = {
			fen: nextBoardFen,
			active_color: this.botColor,
			dices: this.displayDice(),
			gameMoveHistoryMove: {
				from: move.from,
				to: move.to,
				promotion: move.promotion || 'NONE',
				...(this.layout === 'chess960' && castle ? { castle } : {}),
			},
			leftTime: this.getLeftTimeMap(),
		};
		this.historyMap[String(moveIndex)] = newState;
		this.maxMoveIndex = moveIndex;

		if (isKingCaptured) return this.finishBotKingCapture(gameId);
		return 'continue';
	}

	private async finishBotKingCapture(gameId: string): Promise<'stop' | 'king_captured'> {
		this.stopTimer();
		this.gameEndReason = 'mate';
		if (this.currentTurnRecord) {
			this.currentTurnRecord.end_dfen = this.liveBoardFen;
			this.turnHistory.push(this.currentTurnRecord as DiceChessTurnHistory);
			this.currentTurnRecord = null;
		}
		await new Promise((resolve) => setTimeout(resolve, 800));
		if (this.startTime !== gameId || this.gameStatus !== 'bot_thinking') return 'stop';
		this.finish('defeat');
		botStatsStore.recordResult(this.botAlgorithm, 'loss');
		toastStore.error(m.game_toast_defeat_king_captured());
		void this.saveGameRecord(this.playerColor === 'w' ? -1 : 1);
		return 'king_captured';
	}

	/** Greedy Bot Turn logic */
	async botTurn(bypassDoubleCheck = false) {
		if (this.gameStatus !== 'bot_thinking' || this.liveActiveColor === this.playerColor) return;

		// The player's offer — delivered when their turn completed, forced pass included — is answered
		// here, at the bot's own pre-roll gate, which is where a live responder answers one.
		if (this.activeDrawOffer === 'player') {
			const answered = await this.answerPlayerDrawOffer();
			if (!answered) return; // game ended in a draw, or the session moved on beneath us
		}

		if (this.checkBotDoubling(bypassDoubleCheck)) return;

		this.checkBotDrawOffer();

		const gameId = this.startTime;
		const rolledOk = await this.rollBotDice(gameId);
		if (!rolledOk) return;

		const botMoves = await this.fetchBotMovesWithTimeout();
		if (!botMoves) return;

		for (const move of botMoves) {
			const outcome = await this.executeSingleBotMove(move, gameId);
			if (outcome === 'stop' || outcome === 'king_captured') return;
		}

		if (this.startTime !== gameId || this.gameStatus !== 'bot_thinking') return;
		this.gameStatus = 'rolling';
		if (this.toggleActiveColorInFen()) {
			this.liveActiveColor = this.playerColor;
			this.updateStateInHistory({ fen: this.liveBoardFen });
			this.dice.currentDice = [];
			// A completed turn delivers any armed offer.
			this.completeTurnForDraw('bot');
			this.tryAutoRoll();
		} else {
			toastStore.error(m.game_toast_turn_transition_failed());
			this.endSession();
		}
	}

	setMoveIndex(index: number) {
		if (index < 0 || index > this.maxMoveIndex) return;
		// A pending promotion is an in-progress move — its die is already consumed and its
		// orig/dest are fixed, so there's nothing to gain from seeing the live board before it
		// resolves. Mirrors liveGameStore's equivalent guard. Deliberately NOT extended to
		// activeDrawOffer/activeDoubleOffer: offerDraw/offerDouble already read the private
		// liveBoardFen directly (a scrub can't affect their AI decision either way), and blocking
		// navigation there would trap the user in a historical view exactly when they'd want to
		// check the live position before accepting or declining.
		if (this.pendingPromotion !== null) return;
		this.viewedIndex = index === this.maxMoveIndex ? null : index;
	}

	resignGame() {
		if (this.gameStatus === 'idle' || ['victory', 'defeat', 'draw'].includes(this.gameStatus))
			return;
		this.stopTimer();
		// Clear pending offers so their responders cannot fire on the settled game.
		this.drawState = initialDrawOfferState<DrawSide>();
		this.activeDoubleOffer = null;
		this.gameEndReason = 'resign';
		this.finish('defeat');
		botStatsStore.recordResult(this.botAlgorithm, 'loss');
		toastStore.info(m.game_toast_you_resigned());
		if (this.currentTurnRecord) {
			this.currentTurnRecord.end_dfen = this.liveBoardFen;
			this.turnHistory.push(this.currentTurnRecord as DiceChessTurnHistory);
			this.currentTurnRecord = null;
		}
		void this.saveGameRecord(this.playerColor === 'w' ? -1 : 1);
	}

	/** Arm or withdraw the player's standing offer. Withdrawing is always allowed. */
	setArmDrawOffer(armed: boolean) {
		if (!this.isGameLive) return;
		if (!armed) {
			this.drawState = disarmDrawOffer(this.drawState, 'player');
			return;
		}
		const { state, refusal } = armDrawOffer(this.drawState, 'player', this.drawRules);
		this.drawState = state;
		if (refusal) {
			// The control is already disabled in this state, so this only answers a stray call; it says
			// why rather than doing nothing, the same courtesy the server's refusal gets on /live.
			toastStore.error(
				refusal.availableAfterTurns === null
					? m.game_toast_bot_offers_next_draw()
					: m.game_toast_draw_reoffer_turns({ turns: String(refusal.availableAfterTurns) }),
			);
			return;
		}
		toastStore.info(m.game_toast_draw_armed());
	}

	toggleArmDrawOffer() {
		this.setArmDrawOffer(!this.isDrawOfferArmed);
	}

	/**
	 * Answer the bot's delivered offer at the player's own pre-roll gate. Declining rolls the dice,
	 * because at this gate revealing the dice is exactly what a decline means — the same thing the
	 * server does for a live player who declines.
	 */
	respondDraw(accept: boolean) {
		if (!this.isPreRollResponder) return;
		const { state, agreed } = answerDrawOffer(this.drawState, accept);
		this.drawState = state;
		if (agreed) {
			toastStore.success(m.game_toast_you_accepted_draw());
			this.triggerDrawEnd();
			return;
		}
		toastStore.info(m.game_toast_you_declined_draw());
		// No timer to restart: it never stopped for the offer.
		void this.rollDice();
	}

	async offerDouble() {
		if (!this.canUserDouble) return;

		const gameId = this.startTime;
		this.stopTimer();
		this.activeDoubleOffer = 'player';
		toastStore.info(m.game_toast_offering_double());

		await new Promise((resolve) => setTimeout(resolve, 1200));

		if (this.startTime !== gameId) {
			return;
		}

		if (
			this.gameStatus !== 'rolling' ||
			this.liveActiveColor !== this.playerColor ||
			this.activeDoubleOffer !== 'player'
		) {
			this.activeDoubleOffer = null;
			if (this.isGameLive) this.startTimer();
			return;
		}

		const proposedBet = 2 * this.bet;
		// The engine hooks evaluate the dfen's ACTIVE color — the deciding side. It is the
		// player's (pre-roll) turn here, so hand the position over from the bot's perspective by
		// flipping the turn first; asking with the player active inverts the decision (the bot
		// would resign the stake exactly when the player is losing).
		let botAccepts: boolean | null = null;
		try {
			const botFen =
				typeof DiceChess?.endTurn === 'function'
					? DiceChess.endTurn(this.liveBoardFen, this.rulesOptions)
					: null;
			if (botFen && typeof DiceChess?.shouldBotAcceptDouble === 'function') {
				const botDfen = botFen.trim().split(/\s+/).slice(0, 6).join(' ');
				botAccepts = DiceChess.shouldBotAcceptDouble(
					botDfen,
					proposedBet,
					this.botDecisionOptions,
					getPracticeBotRegistry(DiceChess),
				);
			}
		} catch (e) {
			logger.error('Error checking bot accept double', e as Error);
		}

		this.activeDoubleOffer = null;

		if (botAccepts === null) {
			// Engine unavailable or failed: withdraw the offer. Defaulting to "declined" here would
			// resign the game to the player on a mere engine hiccup. Nothing is recorded either —
			// the contract has no DOUBLE_WITHDRAW, and a lone DOUBLE_OFFER would read downstream as
			// an offer the bot ignored. That is why the player's DOUBLE_OFFER is recorded together
			// with the bot's reply below rather than when the offer is made.
			toastStore.info(m.game_toast_double_withdrawn());
			if (this.isGameLive) this.startTimer();
			return;
		}

		if (botAccepts) {
			toastStore.success(m.game_toast_bot_accepted_double());
			this.recordDoubleEvent('DOUBLE_OFFER', this.playerColor, proposedBet);
			this.recordDoubleEvent('DOUBLE_ACCEPT', this.botColor, proposedBet);
			const increment = this.bet;
			this.bet = proposedBet;
			authStore.adjustBalance(-increment);
			this.cubeOwner = this.botColor;
			this.startTimer();
		} else {
			toastStore.info(m.game_toast_bot_declined_double_resigned());
			this.recordDoubleEvent('DOUBLE_OFFER', this.playerColor, proposedBet);
			this.recordDoubleEvent('DOUBLE_DECLINE', this.botColor, proposedBet);
			this.triggerDoubleDeclinedVictory();
		}
	}

	acceptBotDouble() {
		if (this.activeDoubleOffer !== 'bot' || this.gameStatus !== 'bot_thinking') return;
		if (authStore.user.balance < this.bet) {
			// Cannot afford the increment — accepting would under-collect (adjustBalance clamps
			// at 0). Treat as a decline, the same outcome the pre-offer forfeit enforces.
			this.declineBotDouble();
			return;
		}
		toastStore.success(m.game_toast_you_accepted_double());
		const proposedBet = 2 * this.bet;
		this.recordDoubleEvent('DOUBLE_ACCEPT', this.playerColor, proposedBet);
		const increment = this.bet;
		this.bet = proposedBet;
		authStore.adjustBalance(-increment);
		this.cubeOwner = this.playerColor;
		this.activeDoubleOffer = null;
		this.startTimer();
		void this.botTurn(true);
	}

	declineBotDouble() {
		if (this.activeDoubleOffer !== 'bot' || this.gameStatus !== 'bot_thinking') return;
		toastStore.info(m.game_toast_you_declined_double_resigned());
		const proposedBet = 2 * this.bet;
		this.recordDoubleEvent('DOUBLE_DECLINE', this.playerColor, proposedBet);
		this.activeDoubleOffer = null;
		this.doubleDeclined = true;
		this.triggerDoubleDeclinedDefeat();
	}

	/** Put the game in a terminal status and play its jingle: every ending here happens in front of
	 * the player, so each one is heard. */
	private finish(status: 'victory' | 'defeat' | 'draw'): void {
		this.gameStatus = status;
		playCue(resultCue(OUTCOME[status]));
	}

	private triggerDoubleDeclinedVictory() {
		this.stopTimer();
		this.gameEndReason = 'double_declined';
		this.finish('victory');
		botStatsStore.recordResult(this.botAlgorithm, 'win');

		if (this.currentTurnRecord) {
			this.currentTurnRecord.end_dfen = this.liveBoardFen;
			this.turnHistory.push(this.currentTurnRecord as DiceChessTurnHistory);
			this.currentTurnRecord = null;
		}

		void this.saveGameRecord(this.playerColor === 'w' ? 1 : -1);
	}

	private triggerDoubleDeclinedDefeat() {
		this.stopTimer();
		this.gameEndReason = 'double_declined';
		this.finish('defeat');
		botStatsStore.recordResult(this.botAlgorithm, 'loss');

		if (this.currentTurnRecord) {
			this.currentTurnRecord.end_dfen = this.liveBoardFen;
			this.turnHistory.push(this.currentTurnRecord as DiceChessTurnHistory);
			this.currentTurnRecord = null;
		}

		void this.saveGameRecord(this.playerColor === 'w' ? -1 : 1);
	}

	private triggerInsufficientFundsForfeit() {
		this.stopTimer();
		this.insufficientFundsForfeit = true;
		this.gameEndReason = 'double_declined';
		this.finish('defeat');
		botStatsStore.recordResult(this.botAlgorithm, 'loss');
		toastStore.error(m.game_toast_insufficient_funds_forfeit());

		if (this.currentTurnRecord) {
			this.currentTurnRecord.end_dfen = this.liveBoardFen;
			this.turnHistory.push(this.currentTurnRecord as DiceChessTurnHistory);
			this.currentTurnRecord = null;
		}

		void this.saveGameRecord(this.playerColor === 'w' ? -1 : 1);
	}

	/**
	 * The bot's answer to a delivered offer, given before it rolls. Returns false when the caller must
	 * stop: the game ended in a draw, or the session moved on during the decision dwell.
	 *
	 * The turn has already passed to the bot, so the live position IS the bot's perspective — the
	 * synthetic `endTurn` flip the old immediate offer needed is now the position itself. The dice
	 * pool is empty because none have been rolled yet, which is what the engine's draw hooks expect.
	 */
	private async answerPlayerDrawOffer(): Promise<boolean> {
		const gameId = this.startTime;
		await new Promise((resolve) => setTimeout(resolve, BOT_DECISION_MS));
		if (this.startTime !== gameId || this.gameStatus !== 'bot_thinking') return false;

		let botAccepts = false;
		try {
			if (typeof DiceChess?.shouldBotAcceptDraw === 'function') {
				botAccepts = DiceChess.shouldBotAcceptDraw(
					buildDfen(this.liveBoardFen, [], this.botColor),
					this.botDecisionOptions,
					getPracticeBotRegistry(DiceChess),
				);
			}
		} catch (e) {
			logger.error('Error checking bot accept draw', e as Error);
		}

		const { state, agreed } = answerDrawOffer(this.drawState, botAccepts);
		this.drawState = state;
		if (agreed) {
			toastStore.success(m.game_toast_bot_accepted_draw());
			this.triggerDrawEnd();
			return false;
		}
		toastStore.error(m.game_toast_bot_declined_draw());
		return true;
	}

	/**
	 * `side` has just completed a turn — micro-moves played, or a forced pass, which is the case the
	 * standing flag exists for. Delivers their armed offer, if they still hold the right to offer.
	 *
	 * Called at every turn boundary of both seats; the rules module decides whether anything happens.
	 */
	private completeTurnForDraw(side: DrawSide): boolean {
		const { state, delivered } = completeTurn(this.drawState, side, this.drawRules);
		this.drawState = state;
		if (!delivered) return false;
		if (side === 'player') {
			toastStore.info(m.game_toast_draw_sent());
			return true;
		}
		toastStore.info(m.game_toast_bot_offers_draw());
		// The viewer who never wants to be asked is answered on their behalf, exactly as in /live:
		// the offerer cannot tell this apart from a decline made by hand.
		if (preferencesStore.drawOfferPolicy === 'autoDecline') {
			this.drawState = answerDrawOffer(this.drawState, false).state;
			toastStore.info(m.game_toast_draw_declined_auto());
			return false;
		}
		return true;
	}

	private triggerDrawEnd() {
		this.stopTimer();
		this.finish('draw');
		this.gameEndReason = 'agreement';

		if (this.currentTurnRecord) {
			this.currentTurnRecord.end_dfen = this.liveBoardFen;
			this.turnHistory.push(this.currentTurnRecord as DiceChessTurnHistory);
			this.currentTurnRecord = null;
		}

		void this.saveGameRecord(0);
	}

	private getLeftTimeMap(): { [playerId: string]: number } {
		if (this.timeLimit === null) return {};
		// The identity fixed at game start, in play-api's vocabulary — `guest:<uuid>` or `user:<uuid>`.
		// This used to build `user:${authStore.user.id}`, which produced `user:guest` for every
		// anonymous game because the store was a stub whose id was the literal string "guest". The
		// fallback covers a timer map requested before any game started; it cannot happen today
		// (`timeLimit === null` returns above) but leaves nothing keyed by an empty string if it ever
		// does.
		const humanId = this.humanExternalId || authStore.externalId;
		const whiteId = this.playerColor === 'w' ? humanId : `bot:${this.botAlgorithm}`;
		const blackId = this.playerColor === 'b' ? humanId : `bot:${this.botAlgorithm}`;
		return {
			[whiteId]: this.whiteTimeLeft,
			[blackId]: this.blackTimeLeft,
		};
	}

	private toggleActiveColorInFen(): boolean {
		const nextFen = DiceChess.endTurn(this.liveBoardFen, this.rulesOptions);
		if (nextFen) {
			if (this.timeBonus && this.timeLimit !== null) {
				if (this.liveActiveColor === 'w') {
					this.whiteTimeLeft += this.timeBonus * 1000;
				} else {
					this.blackTimeLeft += this.timeBonus * 1000;
				}
			}
			this.liveBoardFen = nextFen.split(/\s+/).slice(0, 6).join(' ');
			this.liveActiveColor = this.liveActiveColor === 'w' ? 'b' : 'w';

			if (this.currentTurnRecord) {
				this.currentTurnRecord.end_dfen = this.liveBoardFen;
				this.turnHistory.push(this.currentTurnRecord as DiceChessTurnHistory);
				this.currentTurnRecord = null;
			}
			return true;
		} else {
			logger.error('Failed to end turn via DiceChess.endTurn');
			return false;
		}
	}

	private updateStateInHistory(update: Partial<BotMoveHistoryState>) {
		const state = this.historyMap[String(this.maxMoveIndex)];
		if (state) {
			Object.assign(state, update);
		}
	}

	private recordedGameRules(): GameRulesInputWire | undefined {
		if (!this.rulesOptions) return undefined;
		let presetId = 'opening-pawn';
		if (this.layout === 'chess960') {
			presetId = this.openingPawn ? 'opening-pawn-960' : 'dice-chess-960';
		}
		return {
			preset_id: presetId,
			profile: 'dicechesscom',
			layout: this.layout,
			roll_policy: this.openingPawn ? 'opening-pawn' : 'standard',
			revision: 1,
			initial_dfen: this.gameStartFen,
			...(this.scharnaglNumber !== undefined && { scharnagl_number: this.scharnaglNumber }),
		};
	}

	private async saveGameRecord(result: number) {
		// Settle the stake before persisting: the winner's payout (or the draw refund) must not
		// silently vanish because the IndexedDB write failed.
		if (this.bet > 0) {
			const playerWon =
				(this.playerColor === 'w' && result === 1) || (this.playerColor === 'b' && result === -1);
			if (playerWon) {
				authStore.adjustBalance(2 * this.bet);
			} else if (result === 0) {
				authStore.adjustBalance(this.bet);
			}
		}
		try {
			const gameRules = this.recordedGameRules();
			const gameRecord: LocalGameRecord = {
				id: generateFallbackGameId(),
				bot_id: `bot:${this.botAlgorithm}`,
				player_color: this.playerColor === 'w' ? 'WHITE' : 'BLACK',
				result,
				start_time: this.startTime,
				sync_status: 'pending',
				moves_history: $state.snapshot(this.turnHistory),
				end_reason: this.gameEndReason,
				time_limit: this.timeLimit,
				time_bonus: this.timeBonus,
				bet: this.bet,
				base_bet: this.baseBet,
				mode: this.mode,
				events: $state.snapshot(this.events),
				...(gameRules && { game_rules: gameRules }),
			};
			chromeStore.pendingGameSaves++;
			try {
				await saveLocalGame(gameRecord);
			} finally {
				chromeStore.pendingGameSaves--;
			}
			logger.info('Game successfully saved to IndexedDB');
		} catch (e) {
			logger.error('Failed to save local game record', e as Error);
		}
	}
}

export const playWithBotStore = new PlayWithBotStore();

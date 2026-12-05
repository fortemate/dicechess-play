import type { Key } from '@lichess-org/chessground/types';
import { getPieceFromFen, buildDfen, getDieValue } from '../../utils/fenUtils';
import type { DieState } from '../playWithBot/playWithBotDice.svelte';
import { LiveClient, randomClientSeed, type ConnStatus } from './liveClient';
import { wsUrl, getMoves, getRulesVersion, liveGameExists } from './liveApi';
import { bundledRulesVersion } from './rulesVersion';
import { getGuestUuid } from '../ingest/guestIdentity';
import { splitDfen, stripDfen } from './dfenUtils';
import {
	castlingSide,
	consumeRookDie,
	dieStateFromValue,
	engineOptions,
	expandTurn,
} from './turnReplay';
import type {
	ClientCommand,
	Clocks,
	DrawOffer,
	Over,
	Players,
	PublicGameState,
	Seat,
	ServerEvent,
	SnapshotTurn,
	Doubling,
	GameResultWire,
	GameRules,
	MayOfferDrawBy,
	Termination,
	PublicRematchStartup,
	PublicStartup,
} from './liveTypes';
import { walkMoveTree, type MoveTree } from '../moveTreeWalker';
import { logger } from '../utils/logger';
import { DiceChess } from '@fortemate/dicechess-engine';
import { buildTurnBlocks } from '../playWithBot/turnBlocks';
import type { BotMoveHistoryState } from '../playWithBot/playWithBotHistory.svelte';
import type { TurnBlock } from '../types';
import { playCue, playDrawOfferSound } from '../sound';
import { historyUci, moveCue, resultCue } from '../soundCues';
import { ROLL_ANIMATION_MS, MOVE_STEP_MS, PASS_DWELL_MS, GAME_END_SUSPENSE_MS } from '../timings';
import { boardMoveKeys, lastMoveKeys } from '../lastMove';
import { toastStore } from '../toastStore.svelte';
import { preferencesStore } from '../preferencesStore.svelte';
import { m } from '#lib/paraglide/messages.js';
import { settlementLine } from './stakeSettlement';
import { fetchGameHistory } from './historyApi';
import { finishedFromHistory } from './finishedFromHistory';
import { DEFAULT_DRAW_RULES, mayOffer, type DrawOfferState } from '../draw/drawRules';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export type LiveStatus = 'connecting' | 'waiting' | 'playing' | 'over';
export type LiveOutcome = 'won' | 'lost' | 'draw';

/**
 * Server-authoritative human-vs-human game state. The server owns the truth: this store applies its
 * versioned events (Snapshot/DiceRolled/TurnPlayed/GameEnded/Rejected), and the local engine is used
 * only to show legal dice-moves and apply moves optimistically for instant feedback.
 * A legal-turn tree is built once at the roll DFEN, never re-rooted after a micro-move. It is used
 * only after /health confirms the bundled rules version. Version skew, unknown rules, a local
 * engine failure or an illegal-turn rejection uses the authoritative server tree instead.
 * A completed turn is sent as SubmitTurn; the server's TurnPlayed confirms it
 * (Rejected rolls the optimistic move back).
 *
 * It exposes the same read-surface Board consumes (see BoardStore), so Board is reused unchanged.
 */
export class LiveGameStore {
	// ── Board read-surface ───────────────────────────────────────────────────
	// `currentBoardFen`/`activeColor`/`currentDice` below are read-only getters, derived from either
	// the live fields (liveFen/liveActiveColor/liveDice) or a historyMap entry, depending on whether
	// the user is browsing history (see `viewedIndex`). Game logic must read the private live fields
	// directly — never the public getters — so scrubbing history can never affect move validation.
	private liveFen = $state<string>(START_FEN);
	private liveActiveColor = $state<'w' | 'b'>('w');
	playerColor = $state<'w' | 'b'>('w');
	gameStatus = $state<LiveStatus>('connecting');

	// ── Live UI state ────────────────────────────────────────────────────────
	private liveDice = $state<DieState[]>([]);
	isAnimatingRoll = $state<boolean>(false); // true while a roll's spin is presenting — either side's (see presentLoop)
	// The seat whose no-legal-moves pass is currently dwelling on screen (drives the dice-panel
	// notice, see presentLoop); null when no pass is presenting.
	passNoticeSeat = $state<Seat | null>(null);
	pendingPromotion = $state<{
		orig: string;
		dest: string;
		color: 'w' | 'b';
		availablePieces: string[];
		dieIndex: number;
	} | null>(null);
	connection = $state<ConnStatus>('connecting');
	// ── Evicted-room fallback (this repo's #109) ─────────────────────────────
	// play-api evicts an ended room with its socket, so a client that arrives after the end — a
	// spectator reloading, a rematch seat that joined after the first-join deadline — never gets
	// `GameEnded` and would retry forever against a board that looks playable. When the socket fails
	// to hold, the archive is asked whether this game is simply over.
	private gameId = '';
	private connectAttempts = 0;
	private archiveProbeInFlight = false;
	/** True when the terminal state was read from the archive rather than seen live. */
	finishedFromArchive = $state<boolean>(false);
	outcome = $state<LiveOutcome | null>(null); // from this player's POV (null for spectators)
	winner = $state<Seat | null>(null); // the winning side, for spectator display
	termination = $state<string | null>(null);
	players = $state<Players | null>(null); // both seats' public faces (bots by name), from the snapshot
	// Competitive eligibility (play-api #290), distinct from the separate training domain.
	// Undefined means an older server did not say; false alone does not identify a casual game.
	rated = $state<boolean | undefined>(undefined);
	ratingDomain = $state<PublicGameState['ratingDomain']>(undefined);
	gameRules = $state<GameRules | undefined>(undefined);
	private readonly rulesOptions = $derived(engineOptions(this.gameRules));
	onEnd?: ((over: Over) => void) | null = null;
	onConnectionStatus?: ((status: ConnStatus) => void) | null = null;

	// ── Stake doubling (play-api ADR-0019, this repo #75) ───────────────────
	// The server's doubling state verbatim; null for a classic game. Amounts are never derived here.
	doubling = $state<Doubling | null>(null);
	// The terminal `Over`, kept so the settlement line can be read from the server's result.
	private over = $state<Over | null>(null);
	/** Authoritative completion, set immediately upon GameEnded or ended snapshot without animation delays. */
	authoritativeOver = $state<Over | null>(null);
	/** Rematch startup phase gate (awaiting_joins, active, aborted) if this game is a rematch. */
	rematchStartup = $state<PublicRematchStartup | null>(null);
	/**
	 * The general join gate (play-api#334): a game by link that waits for its friend, or a rematch
	 * successor. Null on every other game and on a server that predates the gate.
	 */
	startup = $state<PublicStartup | null>(null);
	/**
	 * The game is gone: the server knows no live game with this id and the archive has none either.
	 * That is what is left of a game by link that was cancelled, or whose friend never joined
	 * (#276): such a game ends Aborted, is evicted and is never archived. The socket stops retrying.
	 */
	gone = $state(false);

	// ── Draw offers (play-api #327, this repo #253) ─────────────────────────
	drawOffer = $state<DrawOffer | null>(null);
	drawOfferedBy = $state<Seat | null>(null);
	mayOfferDraw = $state<boolean | null>(null);
	// Per-seat right to offer, which is what MY control reads; `mayOfferDraw` only answers for the
	// side to move and so says nothing while the opponent is on move.
	mayOfferDrawBy = $state<MayOfferDrawBy | null>(null);
	// Mirrors the server's standing flag. Set optimistically when the toggle is used and overwritten
	// by the seat-private DrawOfferArmed frame, which is the only authority on it.
	isDrawOfferArmed = $state<boolean>(false);
	// The last refusal the server gave for arming, so the control can say why rather than just sit
	// disabled. `availableAfterTurns` is present only where a deployment lets the right return.
	drawArmRefusal = $state<{ reason: string; availableAfterTurns: number | null } | null>(null);

	// ── Move History ─────────────────────────────────────────────────────────
	historyMap = $state<Record<string, BotMoveHistoryState>>({});
	maxMoveIndex = $state<number>(0);
	// null = showing the live position; otherwise the historyMap index currently displayed.
	private viewedIndex = $state<number | null>(null);
	// How far the paced reveal (see `presentLoop`) has progressed through historyMap; lags behind
	// `maxMoveIndex` while an opponent's roll/moves are still animating in.
	private presentedIndex = $state<number>(0);
	// Bumped by reset() to invalidate any in-flight presentLoop from a previous game/reconnect.
	private epoch = 0;
	// Which epoch, if any, currently has a presentLoop actively draining historyMap.
	private pumpingEpoch: number | null = null;
	// Set when GameEnded arrives: the result is announced only after the reveal drains
	// to live plus a suspense beat (see scheduleGameEnd/finalizeEnd).
	private pendingOver: Over | null = null;

	historyBlocks = $derived.by<TurnBlock[]>(() =>
		buildTurnBlocks(this.historyMap, this.maxMoveIndex),
	);

	currentBoardFen = $derived.by<string>(() => {
		if (this.viewedIndex !== null)
			return this.historyMap[String(this.viewedIndex)]?.fen ?? this.liveFen;
		if (this.presentedIndex < this.maxMoveIndex)
			return this.historyMap[String(this.presentedIndex)]?.fen ?? this.liveFen;
		return this.liveFen;
	});

	activeColor = $derived.by<'w' | 'b'>(() => {
		if (this.viewedIndex !== null)
			return this.historyMap[String(this.viewedIndex)]?.active_color ?? this.liveActiveColor;
		if (this.presentedIndex < this.maxMoveIndex)
			return this.historyMap[String(this.presentedIndex)]?.active_color ?? this.liveActiveColor;
		return this.liveActiveColor;
	});

	currentDice = $derived.by<DieState[]>(() => {
		let source = this.liveDice;
		if (this.viewedIndex !== null) {
			source = this.historyMap[String(this.viewedIndex)]?.dices ?? this.liveDice;
		} else if (this.presentedIndex < this.maxMoveIndex) {
			source = this.historyMap[String(this.presentedIndex)]?.dices ?? this.liveDice;
		}
		return source.map((d) => ({ ...d }));
	});

	/** Squares to highlight on the board — same index as currentBoardFen, except live: an own
	 * move applies to liveFen optimistically before the server's TurnPlayed lands it in historyMap
	 * (see completeMove/recordTurn), so pendingMoves (not yet confirmed) takes priority there. */
	lastMove = $derived.by<Key[] | undefined>(() => {
		if (this.viewedIndex !== null) return lastMoveKeys(this.historyMap[String(this.viewedIndex)]);
		if (this.presentedIndex < this.maxMoveIndex)
			return lastMoveKeys(this.historyMap[String(this.presentedIndex)]);
		if (this.pendingMoves.length > 0) return this.optimisticLastMove;
		return lastMoveKeys(this.historyMap[String(this.maxMoveIndex)]);
	});

	/** True while the user is browsing a past position, or the paced reveal hasn't caught up to live. */
	isViewingHistory = $derived(this.viewedIndex !== null || this.presentedIndex < this.maxMoveIndex);

	/** True only for a deliberate manual scrub — never during ordinary catch-up pacing. Drives the
	 * "Return to live" banner, which must not appear just because playback is still catching up. */
	isManuallyBrowsing = $derived(this.viewedIndex !== null);

	currentMoveIndex = $derived(this.viewedIndex ?? this.maxMoveIndex);

	// Reactive: `spectator`/`canResign` (and through them the Spectating badge and the resign button) must re-render
	// when `connect()` assigns the seat after the first paint — a plain field would freeze their first evaluation.
	private mySeat = $state<Seat | null>(null);
	private client: LiveClient | null = null;
	private version = -1;
	private pendingMoves = $state<string[]>([]); // optimistic UCI buffer for the turn in progress
	private optimisticLastMove = $state<Key[] | undefined>(undefined);
	private turnTree = $state<MoveTree | null>(null);
	private rulesCompatible: Promise<boolean> = Promise.resolve(false);
	private rollDfen = '';
	private treeRequest = 0;
	private isDicePending = false;
	private confirmedFen = START_FEN; // last server-confirmed position, for rollback
	private confirmedDice: DieState[] = [];

	// ── clocks ─────────────────────────────────────────────────────────────────
	private tick = $state(0); // bumped by a timer so the ticking clock re-renders between server events
	private clockBaseMs = $state<Clocks | null>(null); // remaining per side as of `clockSince`; null = unlimited
	private clockSince = 0; // Date.now() when clockBaseMs was captured
	private targetTickingSeat: Seat | null = null; // side that should tick when presentation catches up
	private tickingSeat = $state<Seat | null>(null); // the side running down now (none between turns / when over / presenting)
	private clockTimer: ReturnType<typeof setInterval> | null = null;

	/** True while a player (not a spectator) is in a live game. */
	get canResign(): boolean {
		return this.mySeat !== null && this.gameStatus !== 'over';
	}

	/** True while an offer is active and awaiting the responder's decision. */
	get isDrawOfferPending(): boolean {
		return this.drawOffer?.pending === true;
	}

	/**
	 * True when this seat may arm a standing draw offer right now — in ANY phase, including the
	 * opponent's turn, which is the only way to carry an offer into a forced pass. Arming reaches
	 * nobody until this seat's own turn completes, so it cannot interrupt the opponent.
	 *
	 * The rule itself comes from the shared `drawRules` module, the same code `/practice` plays out
	 * locally; only the facts it reads are the server's. Everything the server refuses it refuses
	 * again — this decides what the control looks like, never what is allowed.
	 */
	get canArmDrawOffer(): boolean {
		return (
			!this.spectator &&
			this.mySeat !== null &&
			this.gameStatus !== 'over' &&
			this.gameStatus !== 'connecting' &&
			mayOffer(this.drawRulesState, this.mySeat, DEFAULT_DRAW_RULES)
		);
	}

	/**
	 * The server's own answers, in the shared module's vocabulary.
	 *
	 * `lastOfferBy` is read back out of `mayOfferDrawBy`: a seat the server currently withholds the
	 * right from IS the last offerer whose right has not returned yet, and only this seat's own
	 * restriction can matter to the question asked here. That keeps the client correct under any
	 * `PLAY_DRAW_REOFFER_TURNS` — the deployment's value is never shipped to the browser, and the
	 * counter stays 0 because the server flips the flag itself the moment the right comes back.
	 */
	private get drawRulesState(): DrawOfferState<Seat> {
		const seat = this.mySeat;
		const offeredBy = this.drawOfferedBy ?? (seat === 'White' ? 'Black' : 'White');
		return {
			armed: seat !== null && this.isDrawOfferArmed ? [seat] : [],
			pending: this.isDrawOfferPending ? { by: offeredBy } : null,
			lastOfferBy: seat !== null && this.mayOfferDrawBySeat === false ? seat : null,
			turnsSinceLastOffer: 0,
		};
	}

	/** This seat's entry in `mayOfferDrawBy`; `null` when the server has not said. */
	get mayOfferDrawBySeat(): boolean | null {
		if (this.mySeat === null || this.mayOfferDrawBy === null) return null;
		return this.mySeat === 'White' ? this.mayOfferDrawBy.white : this.mayOfferDrawBy.black;
	}

	/** True while THIS seat's delivered offer is waiting on the opponent's answer. */
	get isMyDrawOfferPending(): boolean {
		return this.isDrawOfferPending && this.mySeat !== null && this.drawOfferedBy === this.mySeat;
	}

	/** What the ½ control should show. `hidden` while I am the one being asked: the gate owns that. */
	get drawOfferControlState(): 'hidden' | 'pending' | 'forbidden' | 'armed' | 'idle' {
		if (this.spectator || this.mySeat === null || this.gameStatus === 'over') return 'hidden';
		if (this.isPreRollResponder) return 'hidden';
		if (this.isMyDrawOfferPending) return 'pending';
		if (!mayOffer(this.drawRulesState, this.mySeat, DEFAULT_DRAW_RULES)) return 'forbidden';
		return this.isDrawOfferArmed ? 'armed' : 'idle';
	}

	/** True when the pre-roll gate is active: a draw offer is pending and dice have not yet rolled. */
	get isPreRollGateActive(): boolean {
		return this.isDrawOfferPending && this.liveDice.length === 0 && this.gameStatus !== 'over';
	}

	/** True when the local player is the responder facing a pre-roll draw decision. */
	get isPreRollResponder(): boolean {
		return this.isPreRollGateActive && !this.spectator && this.liveActiveColor === this.playerColor;
	}

	get availableDiceValues(): number[] {
		return this.liveDice.filter((d) => d.allowed && !d.used).map((d) => getDieValue(d));
	}

	/** True for a timed game (clocks present); false for an unlimited one. */
	get hasClocks(): boolean {
		return this.clockBaseMs !== null;
	}

	/** True when watching rather than playing. */
	get spectator(): boolean {
		return this.mySeat === null;
	}

	/** True while opponent moves or roll spin animation are being presented to the user. */
	private get isPresenting(): boolean {
		return (
			this.presentedIndex < this.maxMoveIndex ||
			this.isAnimatingRoll ||
			this.passNoticeSeat !== null
		);
	}

	/** The side whose clock is currently running down, or null when paused (between turns / over / unlimited / presenting). */
	get tickingClockSeat(): Seat | null {
		return this.tickingSeat;
	}

	get whiteClockMs(): number {
		return this.liveMs('White');
	}

	get blackClockMs(): number {
		return this.liveMs('Black');
	}

	/** Remaining ms for `seat`, counting the active side down locally between server updates. */
	private liveMs(seat: Seat): number {
		if (!this.clockBaseMs) return 0;
		const base = seat === 'White' ? this.clockBaseMs.white : this.clockBaseMs.black;
		if (this.tickingSeat === seat && this.gameStatus !== 'over') {
			void this.tick; // re-read each tick so the countdown stays reactive
			return Math.max(0, base - (Date.now() - this.clockSince));
		}
		return Math.max(0, base);
	}

	legalMovesDests = $derived.by<Map<Key, Key[]>>(() => {
		if (this.isViewingHistory) return new Map();
		if (this.isAnimatingRoll) return new Map(); // own roll: no moves until the spin lands
		if (this.gameStatus !== 'playing' || this.liveActiveColor !== this.playerColor)
			return new Map();
		const dice = this.availableDiceValues;
		if (dice.length === 0) return new Map();
		if (this.turnTree !== null) {
			return walkMoveTree(this.turnTree, this.pendingMoves).dests;
		}
		return new Map();
	});

	// ── lifecycle ─────────────────────────────────────────────────────────────
	connect(id: string, token: string | null, as: 'white' | 'black' | null, spectator = false): void {
		this.dispose(); // close any prior socket so a re-connect can't leak it
		this.reset(); // clear stale state when the instance is reused for a different game/seat
		// Explicit spectator mode (ADR 007 / rematch-v1) is read-only on both sides of the socket:
		// the server refuses seat restoration for it, and here it drops any seat this link claimed,
		// so a follower of a rematch chain cannot end up holding a board it is able to play.
		this.gameId = id;
		this.playerColor = !spectator && as === 'black' ? 'b' : 'w';
		if (spectator || as === null) {
			this.mySeat = null;
		} else {
			this.mySeat = as === 'white' ? 'White' : 'Black';
		}
		// Our guest id rides along on a seated connection so the server can bind the seat to us
		// (play-api #285) — without it, a friend-by-link game stays recorded as the creator playing
		// themselves and neither side finds it in their history. A signed-in visitor's session wins
		// over it server-side; spectators send nothing to claim.
		const client = new LiveClient(
			wsUrl(id, spectator ? null : token, !spectator && token ? getGuestUuid() : null, spectator),
		);
		this.client = client;
		client.onStatus((s) => {
			this.connection = s;
			// A second 'connecting' means the first attempt failed: ask the archive once per drop
			// whether the room is gone because the game is over. A live game answers 404 and the
			// socket keeps retrying, so the probe costs one GET per reconnect at most.
			if (s === 'open') {
				this.connectAttempts = 0;
				// A reconnect can attach to a new server deployment without calling connect() again.
				this.rulesCompatible = getRulesVersion()
					.then((version) => version === bundledRulesVersion)
					.catch(() => false);
			} else if (s === 'connecting') {
				this.treeRequest += 1;
				this.turnTree = null;
				this.rulesCompatible = Promise.resolve(false);
				this.connectAttempts += 1;
				if (this.connectAttempts >= 2) void this.probeArchive(this.epoch);
			} else if (s === 'closed') void this.probeArchive(this.epoch);
			// The standing flag is transient server state, dropped when the room's writer forgets this
			// socket, so a reconnect re-states this seat's intent. The server answers with its own view
			// either way, so the two cannot silently disagree.
			if (s === 'open' && this.isDrawOfferArmed) {
				client.send({ ArmDrawOffer: { armed: true } });
			}
			this.onConnectionStatus?.(s);
		});
		client.onEvent((ev) => this.applyEvent(ev));
		// A seated player contributes post-commit dice entropy so the server's opening-roll gate opens
		// promptly; spectators send nothing. LiveClient re-announces it on each reconnect (the server
		// ignores a duplicate or post-roll seed).
		const hello: ClientCommand | null =
			this.mySeat !== null ? { SubmitSeed: { seed: randomClientSeed() } } : null;
		client.connect(hello);
	}

	/** Clear per-game state (the same instance is reused across /live/[id] navigations). */
	private reset(): void {
		this.version = -1;
		this.liveFen = START_FEN;
		this.liveActiveColor = 'w';
		this.liveDice = [];
		this.isAnimatingRoll = false;
		this.passNoticeSeat = null;
		this.pendingOver = null;
		this.authoritativeOver = null;
		this.rematchStartup = null;
		this.startup = null;
		this.gone = false;
		this.pendingPromotion = null;
		this.pendingMoves = [];
		this.turnTree = null;
		this.treeRequest += 1;
		this.isDicePending = false;
		this.confirmedFen = START_FEN;
		this.confirmedDice = [];
		this.outcome = null;
		this.winner = null;
		this.termination = null;
		this.over = null;
		this.doubling = null;
		this.players = null;
		this.rated = undefined;
		this.ratingDomain = undefined;
		this.gameRules = undefined;
		this.drawOffer = null;
		this.drawOfferedBy = null;
		this.mayOfferDraw = null;
		this.mayOfferDrawBy = null;
		this.isDrawOfferArmed = false;
		this.drawArmRefusal = null;
		this.gameStatus = 'connecting';
		this.connectAttempts = 0;
		this.finishedFromArchive = false;
		// The connection status must restart too: the store is reused across /live/[id] navigations, and the previous
		// game's 'open' would otherwise show through until the new socket actually connects.
		this.connection = 'connecting';
		this.clockBaseMs = null;
		this.clockSince = 0;
		this.targetTickingSeat = null;
		this.tickingSeat = null;
		this.historyMap = {};
		this.viewedIndex = null;
		this.maxMoveIndex = 0;
		this.presentedIndex = 0;
		this.epoch += 1; // invalidates any in-flight presentLoop from the previous game
	}

	dispose(): void {
		this.stopClockTimer();
		this.client?.close();
		this.client = null;
		// Invalidate any in-flight presentLoop: without this, leaving the page mid-reveal lets the
		// loop keep waking (and playing roll sounds) against a store nothing renders anymore.
		this.epoch += 1;
	}

	resign(): void {
		this.client?.send({ Resign: {} });
	}

	/**
	 * Cancel a game that still waits for both seats (play-api#334). The server answers with
	 * `GameEnded` (Aborted) when it accepts, and with nothing when the game has meanwhile started —
	 * the activation snapshot is then the answer. Ignored here unless the server says it may.
	 */
	abort(): void {
		if (this.startup?.cancellable && this.awaitingJoins) this.client?.send({ Abort: {} });
	}

	toggleArmDrawOffer(): void {
		this.setArmDrawOffer(!this.isDrawOfferArmed);
	}

	/**
	 * Ask the server to arm or disarm this seat's standing offer. The local flag moves at once so the
	 * control responds to the tap, and the server's own answer overwrites it a moment later — including
	 * snapping back, with a reason, when the request is refused.
	 */
	setArmDrawOffer(armed: boolean): void {
		if (this.spectator || this.mySeat === null) return;
		if (armed && !this.canArmDrawOffer) return;
		this.isDrawOfferArmed = armed;
		this.drawArmRefusal = null;
		this.client?.send({ ArmDrawOffer: { armed } });
	}

	respondDraw(accept: boolean): void {
		if (!this.isPreRollResponder) return;
		this.client?.send({ RespondDraw: { accept } });
	}

	/**
	 * Answer an incoming offer immediately when the viewer has asked never to be interrupted by one.
	 * The offerer cannot distinguish this from a decline made by hand, which is the point: it costs a
	 * player nothing to opt out, and reveals nothing about them.
	 */
	private autoDeclineIfPreferred(): void {
		if (preferencesStore.drawOfferPolicy !== 'autoDecline') return;
		if (!this.isPreRollResponder) return;
		this.client?.send({ RespondDraw: { accept: false } });
		toastStore.info(m.game_toast_draw_declined_auto());
	}

	// ── server events ──────────────────────────────────────────────────────────
	private handleDiceRolled(
		payload: Extract<ServerEvent, { DiceRolled: unknown }>['DiceRolled'],
	): void {
		if (payload.v <= this.version) return;
		this.version = payload.v;
		this.drawOffer = null;
		this.drawOfferedBy = null;
		if (this.rematchStartup?.phase === 'awaiting_joins') {
			this.rematchStartup = { phase: 'active' };
		}
		// A roll means both seats are in: whatever gate held the game has opened.
		if (this.startup?.phase === 'awaiting_joins') {
			this.startup = { ...this.startup, phase: 'active', joinDeadlineAt: null, cancellable: false };
		}
		const { fen6, dice } = splitDfen(payload.dfen);
		const color: 'w' | 'b' = payload.seat === 'White' ? 'w' : 'b';
		this.recordRoll(fen6, color, dice);
		this.syncTurn(payload.dfen, payload.seat, true, payload.legalMoves);
		this.setClocks(payload.clocks, payload.seat);
	}

	private handleTurnPlayed(
		payload: Extract<ServerEvent, { TurnPlayed: unknown }>['TurnPlayed'],
	): void {
		if (payload.v <= this.version) return;
		this.version = payload.v;
		this.isDrawOfferArmed = false;
		this.turnTree = null;
		this.treeRequest += 1;
		this.isDicePending = false;
		this.recordTurn(payload.moves, payload.seat);
		this.confirmedFen = stripDfen(payload.fenAfter);
		this.liveFen = this.confirmedFen;
		this.pendingMoves = [];
		this.liveDice = [];
		this.gameStatus = 'waiting';
		this.freezeClocks();
	}

	private handleDrawOffered(
		payload: Extract<ServerEvent, { DrawOffered: unknown }>['DrawOffered'],
	): void {
		if (payload.v <= this.version) return;
		this.version = payload.v;
		this.drawOffer = { pending: true };
		this.drawOfferedBy = payload.by;
		const responderSeat: Seat = payload.by === 'White' ? 'Black' : 'White';
		this.liveActiveColor = responderSeat === 'White' ? 'w' : 'b';
		this.setClocks(this.clockBaseMs, responderSeat);
		if (this.mySeat === responderSeat) {
			this.gameStatus = 'playing';
			playDrawOfferSound();
			this.autoDeclineIfPreferred();
		} else {
			this.gameStatus = 'waiting';
		}
	}

	private handleDrawEvent(ev: ServerEvent): void {
		if ('DrawOffered' in ev) {
			this.handleDrawOffered(ev.DrawOffered);
			return;
		}
		if ('DrawOfferArmed' in ev) {
			const { armed, reason, availableAfterTurns } = ev.DrawOfferArmed;
			this.isDrawOfferArmed = armed;
			this.drawArmRefusal = reason
				? { reason, availableAfterTurns: availableAfterTurns ?? null }
				: null;
			return;
		}
		if ('DrawDeclined' in ev) {
			if (ev.DrawDeclined.v <= this.version) return;
			this.version = ev.DrawDeclined.v;
			this.drawOffer = null;
			this.drawOfferedBy = null;
		}
	}

	private handleGameEnded(
		payload: Extract<ServerEvent, { GameEnded: unknown }>['GameEnded'],
	): void {
		if (payload.v <= this.version) return;
		this.version = payload.v;
		this.settleClocks(payload.over.termination);
		this.client?.close();
		this.authoritativeOver = payload.over;
		this.pendingOver = payload.over;
		this.scheduleGameEnd(this.epoch);
	}

	/** Roll back our rejected turn; an illegal-turn refusal replaces its hints with the server tree. */
	private handleRejected(payload: Extract<ServerEvent, { Rejected: unknown }>['Rejected']): void {
		if (payload.v <= this.version) return;
		this.version = payload.v;
		if (payload.seat === this.mySeat) {
			this.rollback();
			if (payload.reason === 'illegal turn' && this.isDicePending) {
				this.turnTree = null;
				const request = ++this.treeRequest;
				void this.fetchLegalMoves(this.gameId, this.rollDfen, this.version, this.epoch, request);
			}
			toastStore.error(m.game_toast_move_rejected());
		}
	}

	private handleDoubleEvent(ev: ServerEvent): void {
		if ('DoubleAccepted' in ev) {
			if (ev.DoubleAccepted.v <= this.version) return;
			this.version = ev.DoubleAccepted.v;
			if (this.doubling) {
				const { currentStake, cubeValue, cubeOwner } = ev.DoubleAccepted;
				this.doubling = { ...this.doubling, currentStake, cubeValue, cubeOwner, decision: null };
			}
			return;
		}
		if ('DoubleDeclined' in ev) {
			if (ev.DoubleDeclined.v <= this.version) return;
			this.version = ev.DoubleDeclined.v;
			if (this.doubling) {
				this.doubling = {
					...this.doubling,
					currentStake: ev.DoubleDeclined.currentStake,
					decision: null,
				};
			}
		}
	}

	private applyEvent(ev: ServerEvent): void {
		if ('Snapshot' in ev) {
			this.version = ev.Snapshot.v;
			this.syncState(ev.Snapshot.state, ev.Snapshot.history);
			this.autoDeclineIfPreferred();
			return;
		}
		if ('DiceRolled' in ev) return this.handleDiceRolled(ev.DiceRolled);
		if ('TurnPlayed' in ev) return this.handleTurnPlayed(ev.TurnPlayed);
		if ('DrawOffered' in ev || 'DrawOfferArmed' in ev || 'DrawDeclined' in ev) {
			return this.handleDrawEvent(ev);
		}
		if ('GameEnded' in ev) return this.handleGameEnded(ev.GameEnded);
		if ('Rejected' in ev) return this.handleRejected(ev.Rejected);
		if ('DoubleAccepted' in ev || 'DoubleDeclined' in ev) {
			this.handleDoubleEvent(ev);
		}
	}

	/** Whether the game still waits for a seat to join, by either gate (rematch or game by link). */
	get awaitingJoins(): boolean {
		return (this.startup ?? this.rematchStartup)?.phase === 'awaiting_joins';
	}

	/** When the wait ends, while it lasts: an ISO instant from the server. */
	get joinDeadlineAt(): string | null {
		if (!this.awaitingJoins) return null;
		return (this.startup ?? this.rematchStartup)?.joinDeadlineAt ?? null;
	}

	/** The credits line for a staked game's end ("+10 credits"); null for classic games or while playing. */
	get settlement(): string | null {
		if (this.gameStatus !== 'over' || this.over === null) return null;
		return settlementLine(this.doubling, this.over, this.mySeat);
	}

	private syncState(state: PublicGameState, history?: SnapshotTurn[]): void {
		this.players = state.players ?? null;
		this.rated = state.rated;
		this.ratingDomain = state.ratingDomain;
		this.gameRules = state.gameRules;
		this.doubling = state.doubling ?? null;
		this.rematchStartup = state.rematchStartup ?? null;
		this.startup = state.startup ?? null;
		this.drawOffer = state.drawOffer ?? null;
		this.mayOfferDraw = state.mayOfferDraw ?? null;
		this.mayOfferDrawBy = state.mayOfferDrawBy ?? null;
		if (this.drawOffer?.pending) {
			this.drawOfferedBy = state.activeSeat === 'White' ? 'Black' : 'White';
		} else {
			this.drawOfferedBy = null;
		}

		// Every Snapshot — a fresh join or a reconnect's resync alike — carries the server's full
		// authoritative turn history, so always rebuild historyMap from it rather than appending.
		// LiveClient reattaches a dropped connection transparently, without the page re-running
		// connect()/reset() (see liveClient.ts), so the store's historyMap from before the drop is
		// still there when a resync Snapshot arrives — appending onto it would duplicate every turn.
		if (history !== undefined) {
			// A timer from the previous presentation must not advance into the rebuilt backlog.
			this.epoch += 1;
			this.isAnimatingRoll = false;
			this.passNoticeSeat = null;
			this.rebuildHistory(history);
			if (this.viewedIndex !== null && this.viewedIndex > this.maxMoveIndex)
				this.viewedIndex = null;
		}

		if ('Ended' in state.status) {
			this.liveFen = stripDfen(state.dfen);
			// The server's final clocks are already settled in the snapshot; adopt them without re-zeroing.
			this.setClocks(state.clocks, null);
			this.authoritativeOver = state.status.Ended.over;
			// Joining/refreshing into a finished game announces immediately — no suspense.
			this.finalizeEnd(state.status.Ended.over);
			return;
		}

		this.syncTurn(state.dfen, state.activeSeat, state.dicePending, state.legalMoves);
		// The current pending roll isn't part of `history` (the server only lists completed turns) —
		// append it as the next entry. The historyMap-empty fallback covers a pre-history server that
		// sent no `history` field at all on a fresh connect.
		if (history !== undefined || Object.keys(this.historyMap).length === 0) {
			this.appendRollEntry(this.liveFen, this.liveActiveColor, this.liveDice);
		}
		// The replayed backlog (plus the current roll) is already known — present it as caught up
		// immediately; only events from here on animate.
		this.presentedIndex = this.maxMoveIndex;

		const clockTicking =
			(state.dicePending || Boolean(state.drawOffer?.pending)) && !this.awaitingJoins;
		this.setClocks(state.clocks, clockTicking ? state.activeSeat : null);
	}

	/** Rebuilds historyMap from scratch using a Snapshot's authoritative `history` — every completed
	 * turn so far. Called on every Snapshot (never just when historyMap is empty), so a reconnect's
	 * resync can never duplicate turns onto what's already there (#132 follow-up). */
	private rebuildHistory(history: SnapshotTurn[]): void {
		this.historyMap = {};
		this.maxMoveIndex = 0;
		if (history.length > 0) this.replayHistory(history);
	}

	/** Adopt the authoritative position + dice for the side to move. */
	private syncTurn(
		dfen: string,
		activeSeat: Seat,
		dicePending = true,
		legalMoves?: MoveTree | null,
	): void {
		const { fen6, dice } = splitDfen(dfen);
		this.confirmedFen = fen6;
		this.liveFen = fen6;
		this.liveActiveColor = activeSeat === 'White' ? 'w' : 'b';
		this.pendingMoves = [];
		this.pendingPromotion = null;
		this.isDicePending = dicePending;
		this.liveDice = dicePending ? dice.map((value) => ({ value, allowed: true, used: false })) : [];
		this.confirmedDice = this.liveDice.map((d) => ({ ...d }));
		const canAct = (dicePending || Boolean(this.drawOffer?.pending)) && activeSeat === this.mySeat;
		this.gameStatus = canAct ? 'playing' : 'waiting';

		this.rollDfen = dfen;
		this.turnTree = legalMoves ?? null; // a server tree is safe while /health is in flight
		const request = ++this.treeRequest;
		if (dicePending && activeSeat === this.mySeat && this.mySeat !== null) {
			void this.prepareTurnTree(dfen, this.version, this.epoch, request);
		}
	}

	/** A request belongs to one roll/snapshot/rejection, even when the same DFEN appears again. */
	private isCurrentTreeRequest(epoch: number, request: number): boolean {
		return (
			this.epoch === epoch &&
			this.treeRequest === request &&
			this.isDicePending &&
			this.authoritativeOver === null &&
			this.gameStatus === 'playing'
		);
	}

	/** Choose one roll-rooted tree after compatibility settles; preserve any in-progress inline walk. */
	private async prepareTurnTree(
		rollDfen: string,
		rollVersion: number,
		requestEpoch: number,
		request: number,
	): Promise<void> {
		const compatible = await this.rulesCompatible;
		if (!this.isCurrentTreeRequest(requestEpoch, request)) return;
		// An inline tree may already have allowed an optimistic move. Keep walking that same root
		// until the next roll rather than replacing a tree midway through a turn.
		if (this.pendingMoves.length > 0 || this.pendingPromotion !== null) return;
		if (compatible) {
			try {
				const tree = this.rulesOptions
					? DiceChess.getLegalTurnTree(rollDfen, this.rulesOptions)
					: DiceChess.getLegalTurnTree(rollDfen);
				if (tree !== null && tree !== undefined) {
					this.turnTree = tree;
					return;
				}
			} catch {
				// The server remains the authority if the local engine cannot build this roll.
			}
		}
		// Older servers may still include a complete authoritative tree in the frame.
		if (this.turnTree !== null) return;
		await this.fetchLegalMoves(this.gameId, rollDfen, rollVersion, requestEpoch, request);
	}

	/** Try the authoritative endpoint twice, accepting only a current pending roll's matching tree. */
	private async fetchLegalMoves(
		gameId: string,
		rollDfen: string,
		rollVersion: number,
		requestEpoch: number,
		request: number,
	): Promise<void> {
		for (let attempt = 0; attempt < 2; attempt++) {
			if (!this.isCurrentTreeRequest(requestEpoch, request)) return;
			try {
				const res = await getMoves(gameId);
				if (!this.isCurrentTreeRequest(requestEpoch, request)) return;
				if (
					res.dfen === rollDfen &&
					res.version >= rollVersion &&
					res.dicePending &&
					res.legalMoves !== null
				) {
					this.turnTree = res.legalMoves;
					return;
				}
			} catch {
				// Retry once; never offer moves from a different rules version or a new root.
			}
		}
		if (!this.isCurrentTreeRequest(requestEpoch, request)) return;
		logger.warn('Failed to fetch an authoritative legal turn tree', { gameId, rollVersion });
	}

	/** Runs once the reveal has drained to live: one suspense beat, then the announcement.
	 * Epoch-guarded so a reset/dispose (or a newer game) mid-beat cancels it. */
	private scheduleGameEnd(epoch: number): void {
		// Mid-reveal: presentLoop re-invokes this once it has drained to live.
		if (this.presentedIndex < this.maxMoveIndex) return;
		void this.finishGameEnd(epoch);
	}

	private async finishGameEnd(epoch: number): Promise<void> {
		await this.sleep(GAME_END_SUSPENSE_MS);
		if (epoch !== this.epoch || this.pendingOver === null) return;
		this.finalizeEnd(this.pendingOver);
		// Only here, where the game ended while the viewer watched: joining a finished game (the
		// snapshot path) or reading it back from the archive announces it silently.
		playCue(resultCue(this.outcome));
	}

	private finalizeEnd(over: Over): void {
		this.applyTerminal(over.result, over.termination);
		this.onEnd?.(over);
	}

	/**
	 * Put the store into its terminal state. Shared by the live path, which then notifies `onEnd`,
	 * and the archive fallback, which does not: `onEnd` drives the end-of-game rating poll and the
	 * reveal that belongs to a game the viewer watched finish.
	 */
	private applyTerminal(result: GameResultWire, termination: string): void {
		this.pendingOver = null;
		this.gameStatus = 'over';
		// `termination` is the wire's own member on the live path; on the archive path it is whatever
		// the archive said, already translated where a live member exists (see `finishedFromHistory`).
		const over: Over = { result, termination: termination as Termination };
		this.over = over;
		// The completion is authoritative however it reached us — the end-of-game surfaces that wait
		// for this, the rematch panel among them, must open for a result read back from the archive too.
		this.authoritativeOver = over;
		this.termination = termination;
		this.liveDice = [];
		this.turnTree = null;
		this.treeRequest += 1;
		this.isDicePending = false;
		this.drawOffer = null;
		this.drawOfferedBy = null;
		this.isDrawOfferArmed = false;
		this.isAnimatingRoll = false; // clears a roll-reveal that was mid-flight when the game ended
		this.passNoticeSeat = null; // likewise a pass notice mid-dwell
		this.pendingMoves = [];
		this.pendingPromotion = null;
		// Always land on the final position: on the event path the reveal has already finished
		// (see scheduleGameEnd); this snap covers the snapshot path and a user who was browsing
		// history when the announcement fired.
		this.viewedIndex = null;
		this.presentedIndex = this.maxMoveIndex;
		this.epoch += 1;
		this.settleClocks(termination);
		// The game is terminal and the room is about to be evicted: stop reconnecting (a no-op otherwise
		// retries against a gone game). The outcome shows via gameStatus, not the connection status.
		this.client?.close();
		if ('Draw' in result) {
			this.outcome = 'draw';
			this.winner = null;
		} else {
			this.winner = result.Win.side;
			if (this.mySeat === null) {
				this.outcome = null;
			} else {
				this.outcome = this.winner === this.mySeat ? 'won' : 'lost';
			}
		}
	}

	/** Read through a method so a guard before an `await` cannot narrow the one after it. */
	private isOver(): boolean {
		return this.gameStatus === 'over';
	}

	/**
	 * Ask the archive whether this game is already over, and if so present it as finished instead of
	 * a board nobody can play. Silent on a 404 (no archive row yet — an ordinary live game, or one
	 * predating the archive) and on a transport failure, both of which leave the socket retrying.
	 */
	private async probeArchive(epoch: number): Promise<void> {
		if (this.isOver() || this.gone || this.archiveProbeInFlight || this.gameId === '') return;
		this.archiveProbeInFlight = true;
		try {
			let history = await fetchGameHistory(this.gameId);
			// Re-check after the await: the live path may have ended the game while this was in flight.
			if (epoch !== this.epoch || this.isOver()) return;
			if (history === null) {
				// No archive: an ordinary live game whose socket dropped, or a game that is gone (#276).
				// Only the second answers 404 for its live state too.
				const live = await liveGameExists(this.gameId);
				if (live !== false || epoch !== this.epoch || this.isOver()) return;
				// The two reads are not one moment: a game that ended between them was evicted after
				// the archive said 404, and its row is there by now. Ask the archive once more before
				// calling the game gone; a failed read throws and leaves the socket retrying.
				history = await fetchGameHistory(this.gameId);
				if (epoch !== this.epoch || this.isOver()) return;
				if (history === null) {
					this.gone = true;
					this.client?.close();
					return;
				}
			}
			const finished = finishedFromHistory(history);
			this.players = history.players;
			this.rated = history.rated;
			this.gameRules = history.gameRules;
			// No snapshot ever arrived on this path, so the board is still at the starting position:
			// put the final one under it before the end screen names a winner.
			this.liveFen = finished.finalFen;
			this.confirmedFen = finished.finalFen;
			this.finishedFromArchive = true;
			this.applyTerminal(finished.result, finished.termination);
		} catch {
			// Network or 5xx: say nothing and let the socket's own backoff carry on.
		} finally {
			this.archiveProbeInFlight = false;
		}
	}

	private rollback(): void {
		this.liveFen = this.confirmedFen;
		this.liveDice = this.confirmedDice.map((d) => ({ ...d }));
		this.pendingMoves = [];
		this.pendingPromotion = null;
		this.gameStatus = this.liveActiveColor === this.playerColor ? 'playing' : 'waiting';
	}

	// ── clocks ──────────────────────────────────────────────────────────────────
	/** Adopt authoritative per-side clocks from an event and set target ticking seat. */
	private setClocks(clocks: Clocks | null, ticking: Seat | null): void {
		this.clockBaseMs = clocks;
		this.targetTickingSeat = clocks ? ticking : null;
		this.updateClockTicking();
	}

	/** Pin both clocks to their current live values and stop ticking — between a completed turn and the next roll. */
	private freezeClocks(): void {
		if (!this.clockBaseMs) return;
		this.clockBaseMs = { white: this.whiteClockMs, black: this.blackClockMs };
		this.clockSince = Date.now();
		this.targetTickingSeat = null;
		this.tickingSeat = null;
		this.stopClockTimer();
	}

	/** Settle clocks at game end: on a flag-fall zero the side that ran out, otherwise pin the live values. */
	private settleClocks(termination: string): void {
		this.stopClockTimer();
		if (!this.clockBaseMs) return;
		if (this.tickingSeat) {
			const key = this.tickingSeat === 'White' ? 'white' : 'black';
			const settled = { ...this.clockBaseMs };
			settled[key] =
				termination === 'Timeout'
					? 0
					: Math.max(0, this.clockBaseMs[key] - (Date.now() - this.clockSince));
			this.clockBaseMs = settled;
		}
		this.targetTickingSeat = null;
		this.tickingSeat = null;
	}

	/**
	 * Synchronizes local clock ticking state with presentation status.
	 * Clocks remain paused while presentation animation is active or game is over.
	 * When presentation finishes, the clock for targetTickingSeat resumes from Date.now().
	 */
	private updateClockTicking(): void {
		if (!this.isPresenting && this.gameStatus !== 'over' && this.targetTickingSeat !== null) {
			const wasTicking = this.tickingSeat === this.targetTickingSeat;
			this.tickingSeat = this.targetTickingSeat;
			if (!wasTicking) {
				this.clockSince = Date.now();
			}
			this.startClockTimer();
		} else {
			this.tickingSeat = null;
			this.stopClockTimer();
		}
	}

	private startClockTimer(): void {
		if (this.clockTimer !== null) return;
		// 100ms so the sub-10s tenths display counts down smoothly.
		this.clockTimer = setInterval(() => (this.tick += 1), 100);
	}

	private stopClockTimer(): void {
		if (this.clockTimer === null) return;
		clearInterval(this.clockTimer);
		this.clockTimer = null;
	}

	// ── move handling (mirrors the vs-bot store, but submits the turn to the server) ──
	handleBoardMove(orig: string, dest: string): void {
		if (this.isViewingHistory) return;
		if (this.isAnimatingRoll) return; // own roll: no moves until the spin lands
		// A pawn on the last rank is waiting for its piece: no other move until it is chosen or
		// cancelled. Its die is already spent, so a move made now would leave the turn one move
		// short and the server would reject it — a game was lost exactly this way on a board that
		// had no promotion chooser.
		if (this.pendingPromotion) return;
		if (this.gameStatus !== 'playing' || this.liveActiveColor !== this.playerColor) return;
		// Don't move optimistically while disconnected — the SubmitTurn would be dropped and the
		// local board would diverge from the server.
		if (this.connection !== 'open') {
			// 'closed' means reconnect attempts are exhausted (see LiveClient.handleDrop) — nothing
			// will bring the move through without a manual reload, unlike a still-retrying 'connecting'.
			toastStore.error(
				this.connection === 'closed'
					? m.game_toast_disconnected_reload()
					: m.game_toast_reconnecting_move(),
			);
			return;
		}
		const dests = this.legalMovesDests.get(orig as Key);
		if (!dests?.includes(dest as Key)) return;

		const piece = getPieceFromFen(this.liveFen, orig);
		if (!piece) return;

		const dieVal = getDieValue(piece);
		const dieIndex = this.liveDice.findIndex(
			(d) => d.allowed && !d.used && getDieValue(d) === dieVal,
		);
		if (dieIndex === -1) return;
		this.liveDice[dieIndex].used = true;

		const isPromotion = piece.toLowerCase() === 'p' && (dest[1] === '8' || dest[1] === '1');
		if (isPromotion) {
			// Capturing the king on the last rank is NOT a promotion: the game ends there, so the
			// engine emits a plain capture and no promotion variants exist. Submitting a suffix
			// anyway costs the whole turn — `applyMove` ignores it locally, but the server's
			// legal-turn index is keyed on the engine's own UCI and rejects `c7d8q` (#177).
			const target = getPieceFromFen(this.liveFen, dest);
			if (target?.toLowerCase() === 'k') {
				this.completeMove(orig, dest, undefined, dieIndex);
				return;
			}
			this.pendingPromotion = {
				orig,
				dest,
				color: this.playerColor,
				availablePieces: this.promotionPieces(orig, dest),
				dieIndex,
			};
			return;
		}
		this.completeMove(orig, dest, undefined, dieIndex);
	}

	completePromotion(piece: string): void {
		if (!this.pendingPromotion) return;
		const { orig, dest, dieIndex } = this.pendingPromotion;
		this.pendingPromotion = null;
		this.completeMove(orig, dest, piece, dieIndex);
	}

	cancelPromotion(): void {
		if (!this.pendingPromotion) return;
		this.liveDice[this.pendingPromotion.dieIndex].used = false;
		this.pendingPromotion = null;
		// Snap the piece back by briefly clearing the FEN (same trick as the vs-bot board).
		const fen = this.liveFen;
		this.liveFen = '';
		setTimeout(() => (this.liveFen = fen), 0);
	}

	private promotionPieces(orig: string, dest: string): string[] {
		return walkMoveTree(this.turnTree, this.pendingMoves).getPromotions(orig, dest);
	}

	private completeMove(
		orig: string,
		dest: string,
		promo: string | undefined,
		dieIndex: number,
	): void {
		const oldFen = this.liveFen;
		const dice = this.liveDice
			.filter((d, i) => d.allowed && (!d.used || i === dieIndex))
			.map((d) => getDieValue(d));
		const nextRaw = DiceChess.applyMove(
			buildDfen(oldFen, dice, this.liveActiveColor),
			orig,
			dest,
			promo,
			this.rulesOptions,
		);
		if (!nextRaw) {
			this.liveDice[dieIndex].used = false; // engine rejected; free the die
			return;
		}
		this.liveFen = stripDfen(nextRaw);
		const uci = orig + dest + (promo ?? '');
		const castle = castlingSide(oldFen, orig, dest, this.rulesOptions?.layout);
		if (castle) consumeRookDie(this.liveDice);
		playCue(castle ? 'castle' : moveCue(oldFen, uci));
		this.optimisticLastMove = boardMoveKeys({
			from: orig,
			to: dest,
			promotion: promo ?? 'NONE',
			castle: this.rulesOptions?.layout === 'chess960' ? castle : undefined,
		});
		this.pendingMoves.push(uci);

		const capturedKing = getPieceFromFen(oldFen, dest)?.toLowerCase() === 'k';
		const turnComplete = capturedKing || walkMoveTree(this.turnTree, this.pendingMoves).isComplete;
		if (turnComplete) this.submitTurn();
	}

	private submitTurn(): void {
		this.gameStatus = 'waiting'; // optimistic: turn sent, await the server's TurnPlayed / Rejected
		const offer = this.isDrawOfferArmed;
		this.isDrawOfferArmed = false;
		this.client?.send({
			SubmitTurn: {
				moves: [...this.pendingMoves],
				...(offer ? { offerDraw: true } : {}),
			},
		});
	}

	setMoveIndex(index: number): void {
		if (index < 0 || index > this.maxMoveIndex) return;
		// Prevent history navigation during an active turn — a pending promotion is already an
		// in-progress live move (its die is consumed before pendingMoves is populated).
		if (this.pendingMoves.length > 0 || this.pendingPromotion !== null) return;
		// Scrubbing during in-flight catch-up pacing (presentedIndex < maxMoveIndex) is intentionally
		// unguarded: it snaps straight to the requested historyMap entry and shows the manual-browsing
		// "Return to live" banner, interrupting the paced reveal. Matches the equivalent, already-
		// accepted gap in the offline bot mode's own scrub-vs-timer interaction.
		this.viewedIndex = index === this.maxMoveIndex ? null : index;
	}

	/** Appends a ROLL entry (`gameMoveHistoryMove: null`) at the next index — index 0 when historyMap
	 * is still empty (a brand-new game's opening roll), otherwise right after the last recorded turn
	 * (a joining client's current pending roll, appended once `replayHistory` has caught historyMap
	 * up to it). */
	private appendRollEntry(fen: string, color: 'w' | 'b', dice: DieState[]): void {
		const nextIndex = Object.keys(this.historyMap).length === 0 ? 0 : this.maxMoveIndex + 1;
		this.historyMap[String(nextIndex)] = {
			fen,
			active_color: color,
			dices: dice.map((d) => ({ ...d })),
			gameMoveHistoryMove: null,
		};
		this.maxMoveIndex = nextIndex;
	}

	/** Reconstructs every completed turn from a joining Snapshot's `history` into historyMap, starting
	 * at index 0 from the game's known opening position. Each SnapshotTurn is a roll plus the moves
	 * played on it (or none, for a forced pass) — the same shape `recordRoll`/`recordTurn` build
	 * incrementally as DiceRolled/TurnPlayed events arrive live, but replayed here without pacing
	 * (schedulePresentation), since a joining client shouldn't animate a backlog it never saw roll in. */
	private replayHistory(history: SnapshotTurn[]): void {
		let fen = this.gameRules ? stripDfen(this.gameRules.initialDfen) : START_FEN;
		for (const turn of history) {
			const color: 'w' | 'b' = turn.seat === 'White' ? 'w' : 'b';
			const diceState = turn.dice.map((value) => dieStateFromValue(value, color));
			this.appendRollEntry(fen, color, diceState);
			this.appendTurnEntries(fen, color, diceState, turn.moves);
			// Chain from the server's authoritative post-turn position (not the local replay's
			// derived fen) so per-turn engine differences can't compound across a long backlog.
			fen = stripDfen(turn.fenAfter);
		}
	}

	private recordRoll(fen: string, color: 'w' | 'b', dice: string[]): void {
		if (Object.keys(this.historyMap).length === 0) return;
		const nextIndex = this.maxMoveIndex + 1;
		this.historyMap[String(nextIndex)] = {
			fen,
			active_color: color,
			dices: dice.map((value) => ({ value, allowed: true, used: false })),
			gameMoveHistoryMove: null,
		};
		this.maxMoveIndex = nextIndex;
		this.schedulePresentation();
	}

	private recordTurn(moves: string[], seat: Seat): void {
		if (Object.keys(this.historyMap).length === 0) return;
		const color: 'w' | 'b' = seat === 'White' ? 'w' : 'b';
		this.appendTurnEntries(this.confirmedFen, color, this.confirmedDice, moves);
		this.schedulePresentation();
	}

	/** Applies a turn's UCI micro-moves onto `boardFen`/`dice`, pushing one historyMap entry per move
	 * (or one PASS entry if `moves` is empty) starting at `this.maxMoveIndex + 1`. Shared by the live
	 * incremental path (`recordTurn`, replaying on top of the current confirmed position/dice) and
	 * `replayHistory` (replaying a joining client's backlog, turn by turn from the opening position).
	 * Returns the resulting board fen, so a caller chaining multiple turns can feed it back in.
	 *
	 * The engine walk itself is `expandTurn` (`./turnReplay`) — this method only owns the
	 * historyMap-index bookkeeping, shared with `reconstructServerHistory`'s archived-game replay
	 * (#163), which needs the same per-move engine walk but has no `historyMap` of its own to push
	 * into.
	 */
	private appendTurnEntries(
		boardFen: string,
		color: 'w' | 'b',
		dice: DieState[],
		moves: string[],
	): string {
		const { entries, resultFen } = expandTurn(boardFen, color, dice, moves, this.rulesOptions);
		for (const entry of entries) {
			const nextIndex = this.maxMoveIndex + 1;
			this.historyMap[String(nextIndex)] = {
				fen: entry.fen,
				active_color: color,
				dices: entry.dices,
				gameMoveHistoryMove: entry.move,
			};
			this.maxMoveIndex = nextIndex;
		}
		return resultFen;
	}

	private sleep(ms: number): Promise<void> {
		return new Promise((resolve) => setTimeout(resolve, ms));
	}

	private schedulePresentation(): void {
		this.updateClockTicking();
		if (this.pumpingEpoch === this.epoch) return; // a loop for the current epoch is already draining
		this.pumpingEpoch = this.epoch;
		void this.presentLoop(this.epoch);
	}

	/** Reveals new historyMap entries one at a time: a roll gets a spin (with sound), a move
	 * pauses on the old position first, and a no-legal-moves PASS dwells with a notice up
	 * (passNoticeSeat drives the dice-panel banner) while the passed roll's dice stay on screen.
	 * Every ROLL and PASS is paced — the player's own included, matching the offline bot mode
	 * (interaction is gated during the spin via the isAnimatingRoll checks in
	 * legalMovesDests/handleBoardMove). Only the player's own MOVES are skipped: their own turn
	 * already applied live and interactively as they played it (see syncTurn), so there's nothing
	 * left to "catch up" for them; the opponent's entries (or, for a spectator, either side's)
	 * get animated in full.
	 *
	 * Note: if the player's own roll arrives while an opponent's earlier multi-move turn is still
	 * being revealed, it queues behind it — legalMovesDests/handleBoardMove stay blocked (via
	 * isViewingHistory) until the opponent's moves finish animating in order, and the roll's
	 * spin+sound then fire when it actually presents. This is intentional: the player sees the
	 * opponent's whole turn land before the board becomes theirs to act on. */
	private async presentRoll(nextIndex: number, epoch: number): Promise<boolean> {
		this.presentedIndex = nextIndex; // dice values visible immediately, spin plays on top
		this.isAnimatingRoll = true;
		this.updateClockTicking();
		playCue('dice_roll');
		await this.sleep(ROLL_ANIMATION_MS);
		if (epoch !== this.epoch) return false;
		this.isAnimatingRoll = false;
		this.updateClockTicking();
		return true;
	}

	private async presentPass(
		entry: BotMoveHistoryState,
		nextIndex: number,
		epoch: number,
	): Promise<boolean> {
		// The passed roll's entry is still on display, dice visible — hold it with the
		// notice up, then move on.
		this.passNoticeSeat = entry.active_color === 'w' ? 'White' : 'Black';
		this.updateClockTicking();
		playCue('no_move'); // after the roll's spin: the dice have landed
		await this.sleep(PASS_DWELL_MS);
		if (epoch !== this.epoch) return false; // reset()/endGame already cleared the notice
		this.passNoticeSeat = null;
		this.presentedIndex = nextIndex;
		this.updateClockTicking();
		return true;
	}

	private async presentMove(
		entry: BotMoveHistoryState,
		nextIndex: number,
		epoch: number,
	): Promise<boolean> {
		this.updateClockTicking();
		await this.sleep(MOVE_STEP_MS); // pause on the OLD position, then reveal
		if (epoch !== this.epoch) return false;
		const before = this.historyMap[String(this.presentedIndex)]?.fen;
		this.presentedIndex = nextIndex;
		this.updateClockTicking();
		const move = entry.gameMoveHistoryMove;
		if (before && move) playCue(move.castle ? 'castle' : moveCue(before, historyUci(move)));
		return true;
	}

	private presentEntry(
		entry: BotMoveHistoryState,
		nextIndex: number,
		epoch: number,
	): Promise<boolean> {
		const move = entry.gameMoveHistoryMove;
		if (move === null) return this.presentRoll(nextIndex, epoch);
		// PASS convention from recordTurn: a turn entry whose move has empty squares.
		if (move?.from === '') return this.presentPass(entry, nextIndex, epoch);
		return this.presentMove(entry, nextIndex, epoch);
	}

	private async presentLoop(epoch: number): Promise<void> {
		try {
			while (this.presentedIndex < this.maxMoveIndex) {
				if (epoch !== this.epoch) return;

				const nextIndex = this.presentedIndex + 1;
				const entry = this.historyMap[String(nextIndex)];
				if (!entry) return;

				const move = entry.gameMoveHistoryMove;
				const alreadySeenLive = !this.spectator && entry.active_color === this.playerColor;

				// Own moves were played live by the player; own ROLLS and PASSES present like anyone's.
				if (alreadySeenLive && move !== null && move?.from !== '') {
					this.presentedIndex = nextIndex;
					continue;
				}

				const ok = await this.presentEntry(entry, nextIndex, epoch);
				if (!ok) return;
			}
			// Fully caught up: if the game already ended on the wire, the final move has now
			// landed — run the suspense beat and announce.
			if (this.pendingOver !== null) void this.finishGameEnd(epoch);
		} finally {
			// Cleared synchronously on the same tick the loop exits (rather than in a .finally()
			// chained by the caller), so a new schedulePresentation() call can never observe a stale
			// pumpingEpoch from a loop that has already finished but not yet "reported back".
			if (this.pumpingEpoch === epoch) this.pumpingEpoch = null;
			if (epoch === this.epoch) this.updateClockTicking();
		}
	}
}

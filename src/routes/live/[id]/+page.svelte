<script lang="ts">
	import { untrack } from 'svelte';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import Board from '../../../components/Board.svelte';
	import PawnPromotionSelector from '../../../components/PawnPromotionSelector.svelte';
	import PlayerStrip from '../../../components/PlayerStrip.svelte';
	import TurnCard from '../../../components/TurnCard.svelte';
	import PreRollDrawGate from '../../../components/PreRollDrawGate.svelte';
	import GameActions from '../../../components/GameActions.svelte';
	import GameFrame from '../../../components/GameFrame.svelte';
	import MoveList from '../../../components/MoveList.svelte';
	import MoveStepper from '../../../components/MoveStepper.svelte';
	import GameResultCard from '../../../components/GameResultCard.svelte';
	import GameWaitingCard from '../../../components/GameWaitingCard.svelte';
	import BotRematchButton from '../../../components/BotRematchButton.svelte';
	import RematchControl from '../../../components/RematchControl.svelte';
	import SpectatorFollowPanel from '../../../components/SpectatorFollowPanel.svelte';
	import WatchActions from '../../../components/WatchActions.svelte';
	import WatchOtherGames from '../../../components/WatchOtherGames.svelte';
	import { recallBotGame } from '#lib/catalog/lastBotGame.js';
	import GameRatingContext from '../../../components/GameRatingContext.svelte';
	import RatingDeltaLine from '../../../components/RatingDeltaLine.svelte';
	import Button from '../../../components/ui/Button.svelte';
	import Card from '../../../components/ui/Card.svelte';
	import Tag from '../../../components/ui/Tag.svelte';
	import { chromeStore } from '#lib/stores/chromeStore.svelte.js';
	import { LiveGameStore } from '#lib/live/liveGameStore.svelte.js';
	import { gameRulesLabel } from '#lib/live/gameRulesLabel.js';
	import { RematchStore } from '#lib/live/rematchStore.svelte.js';
	import { SpectatorFollowStore } from '#lib/live/spectatorFollowStore.svelte.js';
	import { isLiveEnabled } from '#lib/live/liveApi.js';
	import { LiveGamesFeed } from '#lib/arena/liveGamesFeed.svelte.js';
	import { challengeQuery, gameKind, otherGames, rolledLine } from '#lib/live/watching.js';
	import { buildJoinUrl, buildSpectateUrl, parseSeat } from '#lib/live/seatLink.js';
	import { forgetFriendInvite, recallFriendInvite } from '#lib/live/friendInvite.js';
	import { buildReplayUrl, hasReplay } from '#lib/live/replayLink.js';
	import {
		SEAT_LABELS,
		publicPlayer,
		seatDisplayName,
		seatDisplaySub,
		seatRating,
	} from '#lib/live/playerLabel.js';
	import { preferencesStore } from '#lib/preferencesStore.svelte.js';
	import { preloadSounds } from '#lib/sound.js';
	import { endReasonLabel } from '#lib/gameOutcome.js';
	import { toastStore } from '#lib/toastStore.svelte.js';
	import { m } from '#lib/paraglide/messages.js';
	import { fetchGameRatingChange } from '#lib/live/ratingApi.js';
	import { ratingPollStep, type RatingOutcome } from '#lib/live/ratingDelta.js';
	import type { Seat } from '#lib/live/liveTypes.js';
	import { RESIGN_CONFIRM_MS } from '#lib/timings.js';

	// Rating-change poll (play-api #296): GameEnded carries no delta — rating application is an
	// asynchronous batch job — so the client asks the game's own rating endpoint until the batch
	// reports it applied, and gives up silently if it never does.
	//
	// The window is deliberately generous — three minutes, at a cadence that costs a dozen small
	// requests in the normal case: play-api's batch polls its queue every RATING_INTERVAL_SECONDS
	// (60 by default) and drains a backlog oldest-first, so a delta arriving a minute or more after
	// the game ends is normal, not a fault. The old 10s window was sized for a poll that stopped at
	// the first CHANGED profile rating — which is exactly what made it report the previous game's
	// change instead of this one's (#235).
	const RATING_POLL_MS = 5000;

	const RATING_POLL_ATTEMPTS = 36;

	const live = new LiveGameStore();
	$effect(() => {
		chromeStore.holdReload = isLiveEnabled() && !live.spectator && live.gameStatus !== 'over';
		return () => {
			chromeStore.holdReload = false;
		};
	});

	let confirmResign = $state(false);

	function setMove(index: number) {
		live.setMoveIndex(index);
	}

	function onKeydown(event: KeyboardEvent) {
		// Disable keyboard navigation during active game play to prevent accidental jumps, unless spectating
		if (live.gameStatus !== 'over' && !live.spectator) return;

		const el = document.activeElement;
		if (
			el &&
			(el.tagName === 'INPUT' ||
				el.tagName === 'TEXTAREA' ||
				el.tagName === 'SELECT' ||
				el.hasAttribute('contenteditable'))
		) {
			return;
		}

		switch (event.key) {
			case 'ArrowLeft':
				setMove(live.currentMoveIndex - 1);
				event.preventDefault();
				break;
			case 'ArrowRight':
				setMove(live.currentMoveIndex + 1);
				event.preventDefault();
				break;
			case 'Home':
				setMove(0);
				event.preventDefault();
				break;
			case 'End':
				setMove(live.maxMoveIndex);
				event.preventDefault();
				break;
		}
	}

	// Board is shown from the player's side, so the opponent's clock sits on top. A spectator has
	// no side: White is at the bottom until they turn the board round, and the player strips and
	// the coordinates follow (#263).
	let flipped = $state(false);
	const boardSide = $derived<'w' | 'b'>(
		live.spectator ? (flipped ? 'b' : 'w') : live.playerColor === 'b' ? 'b' : 'w',
	);
	const bottomSeat = $derived<Seat>(boardSide === 'b' ? 'Black' : 'White');
	const topSeat = $derived<Seat>(bottomSeat === 'White' ? 'Black' : 'White');

	const clockMs = (seat: Seat): number | undefined =>
		live.hasClocks ? (seat === 'White' ? live.whiteClockMs : live.blackClockMs) : undefined;

	// Turn highlight follows the PRESENTED position (consistent with board/dice pacing) and is
	// deliberately independent of clocks: tickingClockSeat is null in unlimited games and nulled
	// between turns, which used to leave the highlight dark or blinking.
	const isActiveSeat = (seat: Seat): boolean =>
		live.gameStatus !== 'over' &&
		live.gameStatus !== 'connecting' &&
		!live.awaitingJoins &&
		(seat === 'White') === (live.activeColor === 'w');

	// One unmistakable your-move cue: a persistent line by the dice panel + a title marker.
	// gameStatus === 'playing' is live truth (my dice are pending). The presented activeColor
	// additionally delays the cue during catch-up pacing until my roll visually lands — but a
	// deliberate manual scrub must NOT flicker it off: it is still my move while I browse.
	const myMove = $derived(
		!live.spectator &&
			live.gameStatus === 'playing' &&
			(live.isManuallyBrowsing || live.activeColor === live.playerColor),
	);
	const turnLine = $derived.by(() => {
		if (live.gameStatus === 'over' || live.gameStatus === 'connecting') return null;
		if (live.awaitingJoins) {
			return awaitingOpponentText;
		}
		if (live.spectator)
			return live.activeColor === 'w' ? m.game_live_turn_white() : m.game_live_turn_black();
		return myMove ? m.game_live_turn_yours() : m.game_live_turn_waiting();
	});
	const endTone = $derived(
		live.outcome === 'won'
			? ('win' as const)
			: live.outcome === 'lost'
				? ('loss' as const)
				: ('neutral' as const),
	);

	const seatName = (seat: Seat): string =>
		seatDisplayName(live.players, seat, bottomSeat, live.spectator);
	const seatSub = (seat: Seat): string => seatDisplaySub(live.players, seat, live.spectator);
	const seatIsBot = (seat: Seat): boolean => publicPlayer(live.players, seat)?.kind === 'Bot';
	const seatRatingOf = (seat: Seat): number | undefined => seatRating(live.players, seat);

	// A seat's name links to its public profile once the game is over — never mid-game, so the board
	// stays free of accidental navigation (#213). Only a registered human has one; bots and
	// unregistered guests don't, so they stay plain text.
	const seatProfileHref = (seat: Seat): string | undefined => {
		if (live.gameStatus !== 'over') return undefined;
		const face = publicPlayer(live.players, seat);
		return face?.kind === 'Human' && face.name
			? resolve('/players/[nickname]', { nickname: face.name })
			: undefined;
	};

	// THIS game's rating change for the local player, as recorded by the server (see the
	// RATING_POLL_* constants above). Never a guess, and in particular never a diff of the player's
	// current rating against an earlier one. `null` means "nothing to say at all": not a rated game
	// of mine, or the poll ran out of patience — as opposed to `waiting`, which says the batch simply
	// has not got here yet and is worth showing.
	let ratingOutcome = $state<RatingOutcome | null>(null);
	const gameTimeControl = $derived(
		page.params.id ? recallBotGame(page.params.id)?.timeControl : undefined,
	);
	const gameRatingDomain = $derived(
		ratingOutcome?.details?.ratingDomain !== undefined
			? ratingOutcome.details.ratingDomain
			: live.ratingDomain,
	);
	$effect(() => {
		ratingOutcome = null;
		const gameId = page.params.id;
		if (!gameId || live.gameStatus !== 'over' || live.spectator) return;
		const domain = live.ratingDomain;
		const seat = bottomSeat;
		// Announce the wait before the first request resolves: the batch is a minute behind at worst,
		// and a blank minute is what made this look broken rather than busy.
		ratingOutcome = domain
			? { kind: 'waiting', details: { ratingDomain: domain } }
			: { kind: 'waiting' };

		let alive = true;
		const controller = new AbortController();
		let attempts = 0;
		let timer: ReturnType<typeof setInterval> | undefined;
		const stop = () => {
			alive = false;
			controller.abort();
			clearInterval(timer);
		};
		/** Giving up is a state change, not just a stopped timer: leaving `waiting` on screen forever
		 * would promise a number that is no longer coming. */
		const giveUp = () => {
			ratingOutcome = null;
			stop();
		};
		const tick = async () => {
			attempts += 1;
			try {
				const change = await fetchGameRatingChange(gameId, controller.signal);
				if (!alive) return;
				// null is permanent (no such game / a server that records no ratings), so stop showing
				// a wait; a pending answer is the normal case for a game that just ended.
				if (change === null) return giveUp();
				const step = ratingPollStep(change, seat);
				ratingOutcome = step.outcome;
				if (step.done) stop();
			} catch {
				/* transient — keep trying within the attempt cap */
			}
		};
		tick();
		timer = setInterval(() => {
			if (attempts >= RATING_POLL_ATTEMPTS) return giveUp();
			tick();
		}, RATING_POLL_MS);
		return stop;
	});

	// A finished game's primary action depends on who the OPPONENT was (never the viewer's own
	// seat — a spectator has no opponent of their own, hence the !live.spectator guard): rematching
	// a bot returns to the catalog (wake re-confirms it, since its webhook may have gone quiet
	// since); rematching a human goes back to the lobby to find a new one. Previously this was a
	// hardcoded link to /live (play-a-friend) regardless of context.
	const opponentIsBot = $derived(!live.spectator && seatIsBot(topSeat));

	// The recorded setup for THIS game, when it is a bot game this browser started (#215) — the one
	// case where a same-settings rematch is a promise we can keep, since the live wire carries
	// neither the time control nor a parseable bot identity. Arriving at a finished game by link or
	// in another browser leaves it null, and the pre-existing actions stand unchanged.
	const rematchOffer = $derived.by(() => {
		if (live.gameStatus !== 'over' || !opponentIsBot) return null;
		const id = page.params.id;
		return id ? recallBotGame(id) : null;
	});

	const effectiveTermination = $derived(live.authoritativeOver?.termination ?? live.termination);
	const rematchEligible = $derived(
		!live.spectator && !opponentIsBot && !live.doubling && effectiveTermination !== 'Aborted',
	);

	const rematchStore = new RematchStore();
	const followStore = new SpectatorFollowStore();
	// Only a seatless viewer follows a chain, and only where live play is configured at all.
	const spectatorFollows = $derived(live.spectator && isLiveEnabled());
	// The follow panel normally lives on the end-of-game surfaces, which need the socket to have
	// reported the ending. A spectator who reloads on a game that is already over never gets that:
	// the room is evicted with the game, so the board sits in 'connecting' forever. Their choice to
	// stay here — and the successor they were offered — must survive that, so the rail carries the
	// panel too whenever the follower has something a finished game can say: a live offer window
	// (`deadlineAt`, which an in-progress or ineligible game never has) or a committed successor.
	const railFollowPanel = $derived(
		spectatorFollows && (followStore.status === 'matched' || followStore.deadlineAt !== null),
	);

	$effect(() => {
		const gameId = page.params.id;
		const eligible = rematchEligible;
		const authoritativeOver = live.authoritativeOver;
		if (!gameId || !eligible || !authoritativeOver) {
			untrack(() => rematchStore.dispose());
			return;
		}
		const { token } = parseSeat(page.url);
		untrack(() => {
			rematchStore.onMatched = (nextGameId, join) => {
				const nextUrl = buildJoinUrl(location.origin, nextGameId, join.token, join.seat);
				// eslint-disable-next-line svelte/no-navigation-without-resolve
				void goto(nextUrl);
			};
			rematchStore.init(gameId, token);
		});
		return () => {
			untrack(() => rematchStore.dispose());
		};
	});

	let joinCountdown = $state<number>(0);
	$effect(() => {
		const deadlineStr = live.joinDeadlineAt;
		if (!deadlineStr) {
			joinCountdown = 0;
			return;
		}
		const update = () => {
			const diff = new Date(deadlineStr).getTime() - Date.now();
			joinCountdown = Math.max(0, Math.ceil(diff / 1000));
		};
		update();
		const interval = setInterval(update, 250);
		return () => clearInterval(interval);
	});

	const awaitingOpponentText = $derived(
		joinCountdown > 0
			? m.game_live_awaiting_opponent_countdown({ seconds: joinCountdown })
			: m.game_live_awaiting_opponent(),
	);
	// The same countdown as minutes and seconds ("9:41"), for the ten minutes a friend has to join.
	const joinLeft = $derived(
		joinCountdown > 0
			? `${Math.floor(joinCountdown / 60)}:${String(joinCountdown % 60).padStart(2, '0')}`
			: null,
	);

	// The finished game's public replay (#216). Available to spectators too — the replay wire is
	// anonymized, and someone who watched the game has as much reason to keep the link as a player.
	const replayId = $derived.by(() => {
		const id = page.params.id;
		return id && hasReplay(live.gameStatus, live.termination) ? id : null;
	});

	let copiedLink = $state(false);
	async function copyReplayLink() {
		if (!replayId) return;
		try {
			await navigator.clipboard.writeText(buildReplayUrl(location.origin, replayId));
			copiedLink = true;
			setTimeout(() => (copiedLink = false), 1500);
		} catch {
			// Blocked or unavailable clipboard (insecure context, permission denied). "Watch replay"
			// sits right next to this, so the address bar is one click away — say that instead of
			// failing silently.
			toastStore.error(m.game_toast_copy_replay_failed());
		}
	}

	// The board is the primary element: hide the app chrome while on the live board.
	$effect(() => {
		chromeStore.zen = true;
		return () => {
			chromeStore.zen = false;
		};
	});

	// (Re)connect when the game id changes; tear the socket down on teardown/navigation.
	$effect(() => {
		const id = page.params.id;
		if (!id) return;
		const { token, as, spectate } = parseSeat(page.url);
		preloadSounds(); // fetch + arm the gesture unlock before the first roll arrives
		live.connect(id, token, as, spectate);
		return () => live.dispose();
	});

	// Spectator continuation (#106). A watched game's room — and with it the socket — is gone the
	// moment the game ends, so following the same two people into their rematch is a public read of
	// its own, never a seat: `SpectatorFollowStore` polls the continuation and opens each successor
	// in explicit spectator mode. Players never follow this way; their own rematch control carries
	// them into the successor holding a seat.
	$effect(() => {
		const id = page.params.id;
		if (!id || !spectatorFollows) {
			untrack(() => followStore.dispose());
			return;
		}
		untrack(() => {
			followStore.onFollow = (nextGameId) => {
				// eslint-disable-next-line svelte/no-navigation-without-resolve
				void goto(buildSpectateUrl(location.origin, nextGameId));
			};
			followStore.init(id);
		});
		return () => {
			untrack(() => followStore.dispose());
		};
	});

	// The watched game reaching its end is what opens the offer window; from here the follower
	// reads on its own, independently of the socket that is about to close.
	$effect(() => {
		if (live.gameStatus === 'over' && spectatorFollows) {
			untrack(() => followStore.sourceEnded());
		}
	});

	// The watching view (#263). The other live games are read only for a spectator, and only
	// while the page is shown; a spectator moves on to the game the Arena would feature next.
	const gamesFeed = new LiveGamesFeed();
	$effect(() => {
		if (!live.spectator || !isLiveEnabled()) return;
		return gamesFeed.start();
	});
	const others = $derived(otherGames(gamesFeed.games, page.params.id));
	const nextGameHref = $derived(
		others[0]
			? `${resolve('/live/[id]', { id: others[0].gameId })}?spectate=1`
			: resolve('/arena/live'),
	);
	const OTHERS_ID = 'watch-other-games';
	// Scrolled to, never navigated to: a fragment in the address changes `page.url`, on which the
	// connection of this page depends, and a reconnect would reset what the spectator is looking at.
	function showOthers() {
		const block = document.getElementById(OTHERS_ID);
		block?.scrollIntoView({ block: 'start' });
		block?.querySelector<HTMLElement>('a[href]')?.focus({ preventScroll: true });
	}

	// "Challenge" beside a bot leads to Play with that bot preselected. Only a spectator gets it:
	// a player is in a game, and the strip of a game is free of navigation.
	const seatChallenge = (seat: Seat) => {
		const face = publicPlayer(live.players, seat);
		if (!live.spectator || face?.kind !== 'Bot' || !face.name) return undefined;
		return {
			href: `${resolve('/play')}${challengeQuery(face.name)}`,
			label: m.game_watch_challenge(),
			describedAs: m.game_watch_challenge_named({ name: face.name }),
		};
	};

	// The dice of the side to move, with its name, for someone who is neither side.
	const watchedDiceLine = $derived(
		live.spectator
			? rolledLine(seatName(live.activeColor === 'w' ? 'White' : 'Black'), live.currentDice)
			: undefined,
	);

	// The link of the game, for someone to watch it too.
	let sharedLink = $state(false);
	// When the link cannot be copied it is shown, to be copied by hand. Never the address of the
	// page: that may carry a seat, and a seat is not something to pass on.
	let linkToCopy = $state<string | null>(null);
	async function shareGame() {
		const id = page.params.id;
		if (!id) return;
		const link = buildSpectateUrl(location.origin, id);
		try {
			await navigator.clipboard.writeText(link);
			linkToCopy = null;
			sharedLink = true;
			setTimeout(() => (sharedLink = false), 1500);
		} catch {
			linkToCopy = link;
		}
	}
	$effect(() => {
		// Another game on the same page has another link.
		void page.params.id;
		linkToCopy = null;
	});

	const statusText = $derived.by(() => {
		// A dropped connection should show through whatever the last game status was (until it's over).
		if (live.connection === 'closed' && live.gameStatus !== 'over')
			return m.game_live_status_disconnected();
		// Mid-game 'connecting' means a reconnect is in flight (the initial connect still says "Connecting…").
		if (
			live.connection === 'connecting' &&
			live.gameStatus !== 'connecting' &&
			live.gameStatus !== 'over'
		)
			return m.game_live_status_reconnecting();
		// Only while the game is still open: a rematch that aborts on the first-join gate is evicted
		// with this phase still on record, and the seat that DID join must be told it won rather than
		// left waiting for an opponent who can no longer come (#109).
		if (live.gameStatus !== 'over' && live.awaitingJoins) {
			return awaitingOpponentText;
		}
		switch (live.gameStatus) {
			case 'connecting':
				return m.game_live_status_connecting();
			case 'playing':
				return m.game_live_status_your_turn();
			case 'waiting':
				return m.game_live_status_waiting();
			case 'over':
				if (live.termination === 'Aborted') return m.game_live_status_aborted();
				if (live.outcome === 'won') return m.game_over_won();
				if (live.outcome === 'lost') return m.game_over_lost();
				if (live.outcome === 'draw') return m.game_over_draw();
				// A spectator is told who won by name; a nameless seat is named by its colour.
				return live.winner
					? m.game_live_status_seat_won({
							seat: live.spectator ? seatName(live.winner) : SEAT_LABELS[live.winner],
						})
					: m.game_live_status_over();
		}
	});

	// A dropped connection is otherwise invisible whenever dice are on the table (statusText only
	// surfaces via the dice panel's EMPTY state) — this badge is independent of dice/turn state.
	// Skipped for the very first connect: TurnCard's "Connecting…" empty-state already covers it,
	// and the badge would be redundant before there's anything else on screen.
	const connectionBadge = $derived.by(() => {
		if (live.gameStatus === 'over' || live.gone) return null;
		// A game by link that waits says so in its own card; a waiting rematch says it here.
		if (live.awaitingJoins && !waitingForJoin) {
			return m.game_live_badge_awaiting();
		}
		if (live.connection === 'closed') return m.game_live_badge_disconnected();
		if (live.connection === 'connecting' && live.gameStatus !== 'connecting')
			return m.game_live_status_reconnecting();
		return null;
	});

	// Human wording for the wire termination enum ('by KingCaptured' read like a debug dump).
	const endReason = $derived.by(() => {
		switch (live.termination) {
			case 'KingCaptured':
				return endReasonLabel('mate');
			case 'Resign':
				return endReasonLabel('resign');
			case 'Timeout':
				return endReasonLabel('timeout');
			case 'Draw':
				return m.game_live_end_draw_agreed();
			case 'DoubleDeclined':
				return endReasonLabel('double_declined');
			case 'Aborted':
			case null:
				return '';
			default:
				// Aborted gets its own headline
				// A termination this build does not know (the server may add members): say something
				// neutral rather than a blank or a debug dump, and never throw.
				return m.game_live_end_unknown();
		}
	});

	// A no-legal-moves pass is announced as a toast — the same surface the bot game uses —
	// so both game surfaces notify identically. Fires once per dwell (LiveGameStore nulls
	// passNoticeSeat between passes); being transient, it needs no history-browsing gate.
	$effect(() => {
		const seat = live.passNoticeSeat;
		if (seat === null) return;
		if (live.spectator) {
			toastStore.info(m.game_toast_no_legal_moves_seat({ seat: SEAT_LABELS[seat] }));
			return;
		}
		const mine = (seat === 'White') === (live.playerColor === 'w');
		toastStore.info(
			mine ? m.game_toast_no_legal_moves_you() : m.game_toast_no_legal_moves_opponent(),
		);
	});

	// What the ½ control is doing right now, and the one sentence that explains it. The wording of the
	// forbidden state follows the server: it names a number of turns only where a deployment lets the
	// right to offer return on its own, and otherwise says plainly whose turn it is to offer.
	const drawControl = $derived(live.drawOfferControlState);
	const drawLabel = $derived.by(() => {
		switch (drawControl) {
			case 'armed':
				return m.game_draw_label_armed();
			case 'pending':
				return m.game_draw_label_pending_opponent();
			case 'forbidden': {
				const turns = live.drawArmRefusal?.availableAfterTurns ?? null;
				if (turns === null) return m.game_draw_label_forbidden_opponent();
				return turns === 1
					? m.game_draw_label_available_one()
					: m.game_draw_label_available_many({ turns });
			}
			default:
				return m.game_draw_label_idle();
		}
	});

	let resignTimeout: ReturnType<typeof setTimeout> | undefined;

	function disarmResign() {
		clearTimeout(resignTimeout);
		confirmResign = false;
	}

	function resign() {
		if (!confirmResign) {
			confirmResign = true;
			resignTimeout = setTimeout(() => (confirmResign = false), RESIGN_CONFIRM_MS);
			return;
		}
		disarmResign();
		live.resign();
	}

	// Escape backs out of an armed resignation from anywhere; the gate handles its own Escape, and the
	// two never overlap because the resign control is only ever armed by a deliberate first press.
	function onGlobalEscape(event: KeyboardEvent) {
		if (event.key === 'Escape' && confirmResign) {
			event.preventDefault();
			disarmResign();
		}
	}

	// A tap on the board while an offer is pending declines it: before dice exist a board gesture has
	// no other meaning, and in bullet it saves the responder from aiming at a button. Guarded to the
	// responder so a spectator's click does nothing, and to a non-browsing view so scrubbing history
	// is never mistaken for an answer.
	function onBoardPointerDown() {
		if (live.isPreRollResponder && !live.isViewingHistory) live.respondDraw(false);
	}

	$effect(() => () => clearTimeout(resignTimeout));

	// The link to send, when this tab created the game by link (#256).
	const storedInvite = $derived(page.params.id ? recallFriendInvite(page.params.id) : null);
	// Where a game by link is set up, and where a cancelled one returns its creator.
	const friendSetupHref = `${resolve('/play')}?tab=friend`;

	// A game by link the server holds until the friend has joined (#276, play-api#334): its
	// startup gate aborts at the deadline. While it waits there are no dice and no running clock,
	// only the invitation, how long the friend still has, and "Cancel this game". A rematch's gate
	// (`forfeit_absent`) keeps its own wording.
	const heldByLink = $derived(!live.spectator && live.startup?.onDeadline === 'abort');
	const waitingForJoin = $derived(
		heldByLink && live.awaitingJoins && live.gameStatus !== 'over' && !live.gone,
	);
	const waitingInvite = $derived(waitingForJoin ? storedInvite : null);
	// Once the friend is in, the link has done its job.
	$effect(() => {
		if (heldByLink && live.startup?.phase === 'active' && page.params.id)
			forgetFriendInvite(page.params.id);
	});

	// A server without that gate starts the game a few seconds after it is created (#256): the
	// card then says so and stays until the friend's first move, or until the creator hides it.
	// The page cannot know whether the friend has opened the link: that server reports no
	// presence. A finished game and a spectator never show it.
	let inviteHidden = $state(false);
	const friendHasMoved = $derived(
		live.historyBlocks.some(
			// A forced pass is the server's doing, not the friend's: only a move with a piece counts.
			(turn) =>
				(topSeat === 'White' ? turn.whiteMoves : turn.blackMoves).some(
					(move) => move.pieceChar !== null,
				),
		),
	);
	const inviteLink = $derived(
		!inviteHidden &&
			!live.spectator &&
			!heldByLink &&
			!live.gone &&
			live.gameStatus !== 'over' &&
			!friendHasMoved
			? storedInvite
			: null,
	);
	function hideInvite() {
		inviteHidden = true;
		if (page.params.id) forgetFriendInvite(page.params.id);
	}
	$effect(() => {
		if (friendHasMoved && page.params.id) forgetFriendInvite(page.params.id);
	});

	// "Cancel this game" asks the server, and only its answer takes the board away: `GameEnded`
	// with `Aborted`, after which the creator is back on the setup page with nothing left behind
	// (the board is replaced in history, so Back does not return to it). The server may instead
	// have started the game a moment earlier, because the friend arrived; the board then simply
	// carries on. No answer within a few seconds is said out loud and the button returns, but the
	// request stands: the command cannot be withdrawn, so a late `Aborted` still leads back to setup.
	const CANCEL_ANSWER_MS = 6000;
	// Asked for and not yet answered: until the server aborts the game or starts it.
	let cancelRequested = $state(false);
	// The button's busy state, which gives up after `CANCEL_ANSWER_MS`.
	let cancelling = $state(false);
	let cancelTimer: ReturnType<typeof setTimeout> | undefined;
	function cancelGame() {
		if (cancelling) return;
		cancelRequested = true;
		cancelling = true;
		live.abort();
		clearTimeout(cancelTimer);
		cancelTimer = setTimeout(() => {
			if (cancelling && live.authoritativeOver === null && live.awaitingJoins) {
				cancelling = false;
				toastStore.error(m.game_cancel_failed());
			}
		}, CANCEL_ANSWER_MS);
	}
	$effect(() => {
		if (!cancelRequested) return;
		if (live.authoritativeOver?.termination === 'Aborted') {
			clearTimeout(cancelTimer);
			if (page.params.id) forgetFriendInvite(page.params.id);
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- built from resolve() above
			void goto(friendSetupHref, { replaceState: true });
		} else if (!live.awaitingJoins && live.authoritativeOver === null) {
			// The friend sat down first: the game is on, and there is nothing to cancel any more.
			clearTimeout(cancelTimer);
			cancelRequested = false;
			cancelling = false;
		}
	});
	$effect(() => () => clearTimeout(cancelTimer));

	// The game by link ended before it started, and not at this tab's request: the friend never
	// came and the deadline passed, or the friend cancelled while this tab was away. The result does
	// not say which, so the card names neither, and offers the way to try again rather than a bare
	// "Game aborted".
	const inviteEnded = $derived(
		heldByLink &&
			storedInvite !== null &&
			!cancelRequested &&
			live.gameStatus === 'over' &&
			live.termination === 'Aborted' &&
			live.startup?.phase !== 'active',
	);

	// A game that is gone (cancelled, or never joined, and so evicted and not archived) has no
	// link worth keeping.
	$effect(() => {
		if (live.gone && page.params.id) forgetFriendInvite(page.params.id);
	});

	// The friend's strip while the game waits: who is expected, and that they are not there yet.
	const topName = $derived(waitingInvite ? m.game_waiting_invite_friend() : seatName(topSeat));
	const topSub = $derived(
		waitingForJoin
			? waitingInvite
				? m.game_waiting_invite_friend_sub()
				: m.game_waiting_other_sub()
			: seatSub(topSeat),
	);

	const watchedKind = $derived(live.spectator ? gameKind(gameRatingDomain, live.rated) : null);

	// Where a player looks for another person to play: the open tables of Play.
	const openTablesHref = `${resolve('/play')}?tab=table`;

	// What this game is, for the top bar of the frame.
	const frameTitle = $derived(
		m.game_live_title({ white: seatName('White'), black: seatName('Black') }),
	);
</script>

{#snippet endActions()}
	{#if rematchOffer}
		<BotRematchButton setup={rematchOffer} />
		<Button variant="secondary" block href={resolve('/play')}>
			{m.game_live_play_another_bot()}
		</Button>
	{:else if rematchEligible}
		<RematchControl store={rematchStore} />
	{:else if spectatorFollows}
		<SpectatorFollowPanel store={followStore} />
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- built from resolve() above -->
		<Button variant="primary" block href={nextGameHref} data-sveltekit-reload>
			{m.game_watch_another()}
		</Button>
	{:else}
		<!-- Another bot is on the first tab of Play, another person at an open table. -->
		<Button variant="primary" block href={opponentIsBot ? resolve('/play') : openTablesHref}>
			{opponentIsBot ? m.game_live_play_another_bot() : m.game_live_find_another_game()}
		</Button>
	{/if}
	{#if replayId}
		<div class="flex w-full items-stretch justify-center gap-2">
			<Button variant="secondary" class="flex-1" href={resolve('/replay/[id]', { id: replayId })}>
				{m.game_live_watch_replay()}
			</Button>
			<Button variant="secondary" class="flex-1" onclick={copyReplayLink}>
				{copiedLink ? m.game_live_copied() : m.game_live_copy_link()}
			</Button>
		</div>
	{/if}
	<a
		href={live.spectator ? resolve('/arena') : resolve('/play')}
		class="inline-flex min-h-11 items-center rounded-control px-2 text-sm font-semibold text-content-muted transition-colors hover:text-content focus-visible:focus-ring"
	>
		{live.spectator ? m.game_watch_back_to_arena() : m.game_live_back_to_lobby()}
	</a>
{/snippet}

<svelte:head>
	<title>{myMove ? m.game_live_page_title_your_move() : m.game_live_page_title()}</title>
</svelte:head>

<svelte:window
	onkeydown={(event) => {
		onGlobalEscape(event);
		onKeydown(event);
	}}
/>

<GameFrame
	title={frameTitle}
	playerLayout={!live.spectator}
	leaveHref={live.spectator ? resolve('/arena') : resolve('/play')}
	sound={{
		enabled: preferencesStore.soundEnabled,
		toggle: () => preferencesStore.setSoundEnabled(!preferencesStore.soundEnabled),
	}}
	gameKey={page.params.id}
>
	{#snippet status()}
		<!-- A dropped connection is otherwise invisible whenever dice are on the table. -->
		{#if connectionBadge}
			<span role="status">
				<Tag tone={live.connection === 'closed' ? 'danger' : 'highlight'}>{connectionBadge}</Tag>
			</span>
		{/if}
		{#if live.spectator}
			{#if watchedKind}
				<Tag class="max-sm:hidden">{watchedKind}</Tag>
			{/if}
			<Tag tone="highlight">{m.game_live_badge_spectating()}</Tag>
		{/if}
	{/snippet}

	{#snippet top()}
		<PlayerStrip
			name={topName}
			sub={topSub}
			bot={seatIsBot(topSeat)}
			compact
			active={isActiveSeat(topSeat)}
			clockMs={clockMs(topSeat)}
			href={seatProfileHref(topSeat)}
			rating={seatRatingOf(topSeat)}
			action={seatChallenge(topSeat)}
		/>
	{/snippet}

	{#snippet board()}
		<!-- Relative wrapper so the promotion overlay covers the board. The pointer handler is on
		     the wrapper, not an overlay: nothing is ever laid over the board, so the king stays
		     one click away at every moment of the game. -->
		<!-- svelte-ignore a11y_no_static_element_interactions
		     (declining by tapping the board is a pointer shortcut; Escape and the card's own
		     focused button are the keyboard paths) -->
		<div class="relative aspect-square w-full" onpointerdown={onBoardPointerDown}>
			<Board store={live} orientation={boardSide} />
			{#if live.pendingPromotion}
				<PawnPromotionSelector
					color={live.pendingPromotion.color}
					availablePieces={live.pendingPromotion.availablePieces}
					onSelect={(p) => live.completePromotion(p)}
					onCancel={() => live.cancelPromotion()}
				/>
			{/if}
		</div>
	{/snippet}

	{#snippet underBoard()}
		{@const rulesLabel = gameRulesLabel(live.gameRules)}
		{#if rulesLabel}
			<Tag class="self-start">{rulesLabel}</Tag>
		{/if}
		{#if live.isManuallyBrowsing}
			<Button variant="secondary" block onclick={() => setMove(live.maxMoveIndex)}>
				{m.game_live_return_to_live()}
			</Button>
		{/if}
		<!-- The step controls are for looking back at leisure (#279): a finished game, or a game
		     one is only watching. A player in a game has the move list for that, and the button
		     above as the way back. The same rule as for the arrow keys of the move list. -->
		{#if live.gameStatus === 'over' || live.spectator}
			<MoveStepper
				currentMoveIndex={live.currentMoveIndex}
				maxMoveIndex={live.maxMoveIndex}
				onSetMove={(i) => setMove(i)}
			/>
		{/if}
	{/snippet}

	{#snippet bottom()}
		<PlayerStrip
			name={seatName(bottomSeat)}
			sub={seatSub(bottomSeat)}
			bot={seatIsBot(bottomSeat)}
			compact
			active={isActiveSeat(bottomSeat)}
			clockMs={clockMs(bottomSeat)}
			href={seatProfileHref(bottomSeat)}
			rating={seatRatingOf(bottomSeat)}
			action={seatChallenge(bottomSeat)}
		/>
	{/snippet}

	{#snippet card()}
		{#if live.gameStatus === 'over' && inviteEnded}
			<GameResultCard
				headline={m.game_invite_ended_title()}
				tone="neutral"
				reason={m.game_invite_ended_text()}
			>
				<Button variant="primary" block href={friendSetupHref}>{m.game_invite_new_link()}</Button>
			</GameResultCard>
		{:else if live.gameStatus === 'over'}
			<!-- The result takes the place of the turn card, so the board and the move list stay in
			     view. The rating line shows only what the server reports as applied (see the poll
			     above); a change that lands later is announced by the line itself. -->
			<GameResultCard
				headline={statusText ?? m.game_live_status_over()}
				tone={endTone}
				reason={endReason}
				settlement={live.settlement}
			>
				<RatingDeltaLine outcome={ratingOutcome} />
				{@render endActions()}
			</GameResultCard>
		{:else if live.gone}
			<!-- Neither a live game nor an archived one: what is left of a game by link that was
			     cancelled, or that nobody joined in time (#276). -->
			<section
				aria-labelledby="game-gone-title"
				class="flex flex-col gap-1 rounded-card border border-border bg-surface p-4"
			>
				<h2 id="game-gone-title" class="m-0 text-xl leading-tight font-bold text-content">
					{m.game_gone_title()}
				</h2>
				<p class="m-0 text-sm text-content-muted">{m.game_gone_text()}</p>
			</section>
			<Button variant="primary" block href={resolve('/play')}>{m.game_gone_play()}</Button>
		{:else if waitingForJoin}
			<!-- The server holds the game until the friend has joined (#276): no dice and no
			     running clock, only what the wait needs. The creator's tab shows the link; a
			     friend who arrived first is told the game starts when the creator is back. -->
			{#if waitingInvite}
				<GameWaitingCard
					eyebrow={m.game_waiting_invite_eyebrow({
						seat: SEAT_LABELS[bottomSeat],
					})}
					title={m.game_waiting_invite_title()}
					text={m.game_waiting_invite_text()}
					link={waitingInvite}
					linkLabel={m.game_waiting_invite_link_label()}
					status={joinLeft
						? m.game_waiting_invite_status({ time: joinLeft })
						: m.game_waiting_invite_status_untimed()}
				/>
			{:else}
				<GameWaitingCard
					title={m.game_waiting_other_title()}
					text={joinLeft
						? m.game_waiting_other_text({ time: joinLeft })
						: m.game_waiting_other_text_untimed()}
				/>
			{/if}
		{:else}
			{#if inviteLink}
				<!-- This tab created the game by link: the link to send stays here until the friend
				     has moved or the creator hides it. The game itself is already running below. -->
				<GameWaitingCard
					title={m.game_waiting_friend_title()}
					text={m.game_waiting_friend_text()}
					link={inviteLink}
					closeLabel={m.game_waiting_friend_hide()}
					onclose={hideInvite}
				/>
			{/if}
			{#if rematchEligible && live.authoritativeOver && rematchStore.phase !== 'idle' && rematchStore.phase !== 'closed'}
				<Card class="flex flex-col items-center">
					<RematchControl store={rematchStore} compact={true} />
				</Card>
			{:else if railFollowPanel}
				<Card class="flex flex-col items-center">
					<SpectatorFollowPanel store={followStore} compact={true} />
				</Card>
			{/if}
			{#if live.isPreRollGateActive}
				<!-- The gate takes the turn card's slot, so the line that says whose move it is stays
				     above it, as it did before the card carried it. -->
				{#if turnLine}
					<p
						class="m-0 text-center text-sm font-semibold {myMove
							? 'text-content'
							: 'text-content-muted'}"
						aria-live="polite"
					>
						{turnLine}
					</p>
				{/if}
				<PreRollDrawGate
					isResponder={live.isPreRollResponder}
					offeredByName={live.drawOfferedBy ? seatName(live.drawOfferedBy) : null}
					onAccept={() => live.respondDraw(true)}
					onDecline={() => live.respondDraw(false)}
				/>
			{:else}
				<TurnCard
					title={turnLine ?? undefined}
					mine={myMove && !live.isViewingHistory}
					dice={live.currentDice}
					animating={live.isAnimatingRoll}
					emptyText={live.currentDice.length === 0 ? statusText : undefined}
					diceLine={watchedDiceLine}
				/>
			{/if}
		{/if}
	{/snippet}

	{#snippet extra()}
		{#if live.spectator}
			<!-- A spectator reads how the game counts as one word in the top bar, and gets the way
			     on to other games here. -->
			{#if isLiveEnabled()}
				<WatchOtherGames id={OTHERS_ID} games={others} total={gamesFeed.total} />
			{/if}
		{:else if !live.gone}
			<div class="rounded-card border border-border bg-surface/40 p-3">
				<GameRatingContext
					domain={gameRatingDomain}
					rated={live.rated}
					timeControl={gameTimeControl}
					hasSeatRating={seatRatingOf(topSeat) !== undefined ||
						seatRatingOf(bottomSeat) !== undefined}
				/>
			</div>
		{/if}
	{/snippet}

	{#snippet moves(close)}
		<!-- Nothing has been played while a gate holds the game: the list says so instead of
		     showing the empty row of a roll that has not happened. -->
		<MoveList
			historyBlocks={live.awaitingJoins ? [] : live.historyBlocks}
			currentMoveIndex={live.currentMoveIndex}
			maxMoveIndex={live.maxMoveIndex}
			onSetMove={(i) => setMove(i)}
			keyboardNavEnabled={live.gameStatus === 'over' || live.spectator}
			onclose={close}
		/>
	{/snippet}

	{#snippet actions(movesControl)}
		<!-- The standing draw offer is available in every phase, including the opponent's turn:
		     arming reaches nobody until this seat's own turn completes, which is the only way an
		     offer can ride on a forced pass. A spectator has neither control. -->
		{#if live.gone}
			<GameActions moves={movesControl} />
		{:else if waitingForJoin}
			<!-- Nothing has been played, so there is no draw to offer and nothing to resign: the way
			     out is to cancel, which ends the game with no result. -->
			<GameActions
				moves={movesControl}
				cancel={live.startup?.cancellable
					? {
							busy: cancelling,
							disabled: live.connection !== 'open',
							onpress: cancelGame,
						}
					: undefined}
			/>
		{:else if live.spectator}
			<WatchActions
				moves={movesControl}
				{flipped}
				onflip={() => (flipped = !flipped)}
				copied={sharedLink}
				onshare={shareGame}
				link={linkToCopy}
				onothers={showOthers}
			/>
		{:else}
			<GameActions
				moves={movesControl}
				draw={live.canResign && drawControl !== 'hidden'
					? {
							state: drawControl,
							label: drawLabel,
							disabled: live.connection !== 'open',
							ontoggle: () => live.toggleArmDrawOffer(),
						}
					: undefined}
				resign={live.canResign
					? {
							armed: confirmResign,
							armedText: live.doubling
								? m.game_resign_confirm_stake({ stake: live.doubling.currentStake })
								: undefined,
							disabled: live.connection !== 'open',
							disabledReason: m.game_resign_label_disconnected(),
							onpress: resign,
							onblur: disarmResign,
						}
					: undefined}
			/>
		{/if}
	{/snippet}
</GameFrame>

<script lang="ts">
	// The replay of a finished game (#303): one template behind `/replay/[id]`, a game on the
	// server, and `/games/[id]`, a game saved on the device. The two routes used to lay a replay
	// out themselves, differently, and neither used the parts of the redesigned game screen.
	//
	//   - A link back, the two players as the heading and one line about the game.
	//   - The board with a player strip above and below it and the step controls under it.
	//   - Beside it (below it on a phone): the result card, the move list, and whatever else the
	//     route has to say, e.g. the fairness of the dice.
	//
	// It owns what belongs to looking at a replay: the position being viewed, which side is at
	// the bottom, and the keys that step through the game. It loads nothing and knows nothing
	// about where a game came from: the route passes the reconstructed history, the two seats and
	// its own cards as snippets. A replay is a page of the site, not a game in progress, so the
	// site header stays.
	import type { Snippet } from 'svelte';
	import '@lichess-org/chessground/assets/chessground.base.css';
	import '@lichess-org/chessground/assets/chessground.cburnett.css';
	import { m } from '#lib/paraglide/messages.js';
	import { buildTurnBlocks } from '#lib/playWithBot/turnBlocks.js';
	import { lastMoveKeys } from '#lib/lastMove.js';
	import type { ReplaySide } from '#lib/replay/replayView.js';
	import type { BotMoveHistoryState } from '#lib/playWithBot/playWithBotHistory.svelte.js';
	import Chessground from './lib/Chessground.svelte';
	import MoveList from './MoveList.svelte';
	import MoveStepper from './MoveStepper.svelte';
	import PlayerStrip from './PlayerStrip.svelte';
	import Button from './ui/Button.svelte';
	import Card from './ui/Card.svelte';

	interface Seat extends ReplaySide {
		/** The line under the name: the colour, or that this seat is the visitor. */
		sub: string;
		/** The seat's public profile, already resolved by the route. */
		href?: string;
	}

	interface Props {
		/** Where "back" leads, already resolved, and what it is called. */
		backHref: string;
		backLabel: string;
		white: Seat;
		black: Seat;
		/** One line under the heading: what kind of game it was and when. */
		meta: string;
		historyMap: Record<string, BotMoveHistoryState>;
		maxMoveIndex: number;
		/** Show the recorded starting arrangement when a configured game ended before play. */
		showStartingPosition?: boolean;
		/** The side at the bottom when the replay opens. The visitor may turn the board round. */
		orientation?: 'white' | 'black';
		/** Identifies the game. When it changes, the replay starts again from the first position:
		 * SvelteKit reuses the page when one replay links to another. */
		gameKey: unknown;
		/** The result card. */
		result: Snippet;
		/** More cards under the move list. */
		extra?: Snippet;
	}

	let {
		backHref,
		backLabel,
		white,
		black,
		meta,
		historyMap,
		maxMoveIndex,
		showStartingPosition = false,
		orientation: openingOrientation = 'white',
		gameKey,
		result,
		extra,
	}: Props = $props();

	let currentMoveIndex = $state(0);
	let flipped = $state(false);

	$effect(() => {
		void gameKey;
		currentMoveIndex = 0;
		flipped = false;
	});

	const orientation = $derived<'white' | 'black'>(
		flipped ? (openingOrientation === 'white' ? 'black' : 'white') : openingOrientation,
	);
	const top = $derived(orientation === 'white' ? black : white);
	const bottom = $derived(orientation === 'white' ? white : black);

	const historyBlocks = $derived(buildTurnBlocks(historyMap, maxMoveIndex));
	const current = $derived(historyMap[String(currentMoveIndex)]);
	// Give Chessground an empty list on roll and starting positions to clear the previous highlight.
	const lastMove = $derived(lastMoveKeys(current) ?? []);
	const hasMoves = $derived(maxMoveIndex > 0);

	function setMove(index: number) {
		currentMoveIndex = Math.max(0, Math.min(index, maxMoveIndex));
	}

	function onKeydown(event: KeyboardEvent) {
		// The keys belong to a form control while the visitor is in one.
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
		const target: Record<string, number> = {
			ArrowLeft: currentMoveIndex - 1,
			ArrowRight: currentMoveIndex + 1,
			Home: 0,
			End: maxMoveIndex,
		};
		if (!hasMoves || !(event.key in target)) return;
		setMove(target[event.key]);
		event.preventDefault();
	}
</script>

<svelte:window onkeydown={onKeydown} />

{#snippet strip(seat: Seat)}
	<PlayerStrip
		name={seat.name}
		sub={seat.sub}
		bot={seat.bot}
		rating={seat.rating}
		href={seat.href}
		compact
	/>
{/snippet}

<div class="flex flex-col gap-5">
	<header class="flex flex-col gap-1">
		<!-- eslint-disable svelte/no-navigation-without-resolve -- the route passes a resolved path -->
		<a
			href={backHref}
			class="inline-flex min-h-11 w-fit items-center gap-2 font-bold text-primary no-underline hover:underline focus-visible:focus-ring"
		>
			<svg
				width="20"
				height="20"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="2"
				stroke-linecap="round"
				stroke-linejoin="round"
				aria-hidden="true"
			>
				<path d="M19 12H5M11 6l-6 6 6 6" />
			</svg>
			{backLabel}
		</a>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
		<!-- A heading with names is set in the sans face: the serif one has old-style digits. -->
		<h1 class="m-0 text-2xl leading-tight font-bold tracking-tight text-content md:text-3xl">
			{m.game_live_title({ white: white.name, black: black.name })}
		</h1>
		<p class="m-0 text-content-muted">{meta}</p>
	</header>

	<div class="flex flex-col gap-6 lg:flex-row lg:items-start">
		{#if hasMoves || (showStartingPosition && current?.fen)}
			<section
				aria-label={m.games_replay_board()}
				class="flex w-full min-w-0 flex-col gap-2.5 lg:max-w-[640px] lg:flex-1"
			>
				{@render strip(top)}
				<div class="relative aspect-square w-full">
					<Chessground
						class="overflow-hidden rounded-xl"
						fen={current?.fen ?? ''}
						{orientation}
						{lastMove}
						viewOnly={true}
					/>
				</div>
				{@render strip(bottom)}
				{#if hasMoves}
					<div class="flex flex-wrap items-center justify-between gap-2">
						<MoveStepper {currentMoveIndex} {maxMoveIndex} onSetMove={setMove} />
						<Button aria-pressed={flipped} onclick={() => (flipped = !flipped)}>
							{m.game_watch_flip()}
						</Button>
					</div>
				{/if}
			</section>
		{/if}

		<aside class="flex w-full min-w-0 flex-col gap-4 lg:w-[380px] lg:shrink-0">
			{@render result()}

			{#if hasMoves}
				<div class="h-[420px]">
					<MoveList
						{historyBlocks}
						{currentMoveIndex}
						{maxMoveIndex}
						onSetMove={setMove}
						keyboardNavEnabled={true}
					/>
				</div>
			{:else}
				<Card class="text-center text-content-muted">{m.games_replay_no_moves()}</Card>
			{/if}

			{@render extra?.()}
		</aside>
	</div>
</div>

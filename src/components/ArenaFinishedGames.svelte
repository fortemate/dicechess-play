<script lang="ts">
	// The finished games of Arena as rows (#305). Every game is one link to its replay, the
	// whole row.
	//
	// The outcome is told in words, "White won · King captured", and beside the names on a
	// narrow screen. The winner's name is also set heavier and the other one lighter, which only
	// helps the eye along: the words carry the meaning.
	//
	// A seat held by a person carries the "Player" tag; a seat without it is a bot. The rows are
	// dense, so a bot gets no tag of its own: the names need the width.
	//
	// A row is drawn from the listing alone. A rating is the one the seat carried into the game;
	// where the server shows none the row shows none, never "unrated".
	import { resolve } from '$app/paths';
	import { roundsOf, type FinishedGame, type FinishedSeat } from '#lib/arena/finishedGames.js';
	import { terminationLabel } from '#lib/gameOutcome.js';
	import type { Seat } from '#lib/live/liveTypes.js';
	import { seatLabel } from '#lib/live/playerLabel.js';
	import { timeControlTerms } from '#lib/live/timeControls.js';
	import { m } from '#lib/paraglide/messages.js';
	import { getPieceImage } from '#lib/utils/getPieceImage.js';
	import { formatDate, formatWholeNumber } from '../utils/formatters';
	import Tag from './ui/Tag.svelte';

	let { games }: { games: readonly FinishedGame[] } = $props();

	const RESULT_WORDS: Record<FinishedGame['result'], () => string> = {
		white: m.arena_finished_won_white,
		black: m.arena_finished_won_black,
		draw: m.arena_finished_draw,
	};

	const seatOf = (game: FinishedGame, seat: Seat) => {
		const face: FinishedSeat = seat === 'White' ? game.players.white : game.players.black;
		const human = face.kind === 'Human';
		const won = game.result === (seat === 'White' ? 'white' : 'black');
		return {
			seat,
			name: face.name ?? (human ? m.common_player_anonymous() : seatLabel(seat)),
			human,
			rating: face.rating,
			won,
			lost: game.result !== 'draw' && !won,
			mark: won
				? m.arena_finished_mark_won()
				: game.result === 'draw'
					? m.arena_finished_mark_draw()
					: '',
		};
	};
	const outcomeOf = (game: FinishedGame) => {
		const ending = terminationLabel(game.termination);
		const result = RESULT_WORDS[game.result]();
		return ending ? m.arena_finished_outcome({ result, ending }) : result;
	};
	// A control the server could not read back has no terms to show.
	const termsOf = (game: FinishedGame) =>
		game.timeControl ? timeControlTerms(game.timeControl) : m.arena_finished_unknown();
	const openLabel = (game: FinishedGame) =>
		m.arena_finished_open({
			white: seatOf(game, 'White').name,
			black: seatOf(game, 'Black').name,
			outcome: outcomeOf(game),
			terms: termsOf(game),
		});

	// One set of columns for the head and for every row, from the widest breakpoint. Six columns
	// leave a name too little room on anything narrower, so a laptop keeps the compact row.
	const COLUMNS =
		'xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(12.5rem,0.9fr)_7.5rem_3rem_9.5rem]';
	const headClass = 'text-xs font-bold tracking-widest text-content-muted uppercase';
</script>

{#snippet player(info: ReturnType<typeof seatOf>)}
	<span class="flex min-w-0 items-center gap-2">
		<!-- Which side: its king on a square of the board, the same in both themes. -->
		<span
			aria-hidden="true"
			class="flex size-5 shrink-0 items-center justify-center rounded bg-board-light"
		>
			<img
				src={getPieceImage(info.seat === 'White' ? 'K' : 'k')}
				alt=""
				class="size-4 select-none"
				draggable="false"
			/>
		</span>
		<span
			class="min-w-0 truncate {info.won ? 'font-bold' : 'font-medium'} {info.lost
				? 'text-content-muted'
				: 'text-content'}"
		>
			{info.name}
		</span>
		{#if info.mark}
			<!-- Beside the name where the result has no column of its own. -->
			<span class="shrink-0 text-sm font-bold text-content xl:hidden">{info.mark}</span>
		{/if}
		{#if info.human}
			<Tag tone="highlight">{m.arena_player()}</Tag>
		{/if}
		{#if info.rating !== null}
			<span class="shrink-0 text-sm text-content-muted tabular-nums max-sm:hidden">
				{formatWholeNumber(info.rating)}
			</span>
		{/if}
	</span>
{/snippet}

<div class="rounded-card border border-border bg-surface px-4 xl:px-5">
	<div aria-hidden="true" class="grid items-center gap-x-4 py-3 max-xl:hidden {COLUMNS}">
		<span class={headClass}>{m.arena_live_col_white()}</span>
		<span class={headClass}>{m.arena_live_col_black()}</span>
		<span class={headClass}>{m.arena_finished_col_result()}</span>
		<span class={headClass}>{m.arena_live_col_speed()}</span>
		<span class={headClass}>{m.arena_finished_col_turns()}</span>
		<span class={headClass}>{m.arena_finished_col_ended()}</span>
	</div>
	<ul
		aria-label={m.arena_finished_list_label()}
		class="m-0 flex list-none flex-col divide-y divide-border p-0 xl:border-t xl:border-border"
	>
		{#each games as game (game.gameId)}
			{@const rounds = roundsOf(game.turns)}
			<li>
				<a
					href={resolve('/replay/[id]', { id: game.gameId })}
					aria-label={openLabel(game)}
					class="-mx-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 rounded-control px-2 py-2.5 text-content no-underline transition-colors hover:bg-surface-hover focus-visible:focus-ring xl:min-h-13 {COLUMNS}"
				>
					<span class="col-start-1 row-start-1 min-w-0">
						{@render player(seatOf(game, 'White'))}
					</span>
					<span class="col-start-1 row-start-2 min-w-0 xl:col-start-2 xl:row-start-1">
						{@render player(seatOf(game, 'Black'))}
					</span>
					<span class="min-w-0 truncate max-xl:hidden xl:col-start-3 xl:row-start-1">
						<strong class="font-semibold">{RESULT_WORDS[game.result]()}</strong>
						{#if terminationLabel(game.termination)}
							<span class="text-content-muted">· {terminationLabel(game.termination)}</span>
						{/if}
					</span>
					<span
						class="col-start-2 row-start-1 text-right text-sm whitespace-nowrap text-content-muted xl:col-start-4 xl:text-left"
					>
						{termsOf(game)}
					</span>
					<span
						class="text-sm text-content-muted tabular-nums max-xl:hidden xl:col-start-5 xl:row-start-1"
					>
						{#if rounds === null}
							<span aria-label={m.arena_finished_unknown_label()}>
								{m.arena_finished_unknown()}
							</span>
						{:else}
							{rounds}
						{/if}
					</span>
					<span
						class="col-start-2 row-start-2 text-right text-sm whitespace-nowrap text-content-muted tabular-nums xl:col-start-6 xl:row-start-1 xl:text-left"
					>
						{formatDate(game.finishedAt)}
					</span>
				</a>
			</li>
		{/each}
	</ul>
</div>

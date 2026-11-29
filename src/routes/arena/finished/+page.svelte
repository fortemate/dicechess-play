<script lang="ts">
	// The finished games of Arena (#305): the third section. The games that ended in the last
	// days, everyone's, newest first; every row leads to the replay of its game.
	//
	// The server owns the listing: its window, its order, the filters and the paging
	// (`lib/arena/finishedGames`). So a change of filter is a new request, never a narrowing of
	// the rows on screen, and the numbers under the list are the server's.
	//
	// The page owns the state of the controls. Typing in the search waits a moment before it
	// asks, so one word is one request; the other controls ask at once.
	import { onMount } from 'svelte';
	import {
		FINISHED_PAGE,
		NO_FINISHED_FILTERS,
		RESULT_FILTERS,
		isFinishedFiltered,
		type FinishedFilters,
		type ResultFilter,
	} from '#lib/arena/finishedGames.js';
	import { FinishedGamesFeed } from '#lib/arena/finishedGamesFeed.svelte.js';
	import { GAME_KINDS, type GameKind, type SpeedFilter } from '#lib/arena/liveGames.js';
	import { isLiveEnabled } from '#lib/live/liveApi.js';
	import { RATING_CATEGORY_LABELS, RATING_CATEGORY_ORDER } from '#lib/live/ratingCategory.js';
	import { m } from '#lib/paraglide/messages.js';
	import ArenaFinishedGames from '../../../components/ArenaFinishedGames.svelte';
	import ArenaHead from '../../../components/ArenaHead.svelte';
	import ArenaPlayBar from '../../../components/ArenaPlayBar.svelte';
	import Spinner from '../../../components/Spinner.svelte';
	import Button from '../../../components/ui/Button.svelte';
	import Chip from '../../../components/ui/Chip.svelte';
	import { formatWholeNumber } from '../../../utils/formatters';

	/** How long the search waits for the next key before it asks the server. */
	const SEARCH_PAUSE_MS = 300;

	const feed = new FinishedGamesFeed();
	const live = isLiveEnabled();

	let filters = $state<FinishedFilters>({ ...NO_FINISHED_FILTERS });
	let searchTimer: ReturnType<typeof setTimeout> | undefined;

	const read = () => void feed.load(filters);
	onMount(() => {
		if (live) read();
		return () => clearTimeout(searchTimer);
	});

	function set(change: Partial<FinishedFilters>) {
		clearTimeout(searchTimer);
		filters = { ...filters, ...change };
		read();
	}
	function search(text: string) {
		clearTimeout(searchTimer);
		filters = { ...filters, query: text };
		searchTimer = setTimeout(read, SEARCH_PAUSE_MS);
	}

	const filtered = $derived(isFinishedFiltered(filters));
	const more = $derived(Math.min(FINISHED_PAGE, Math.max(0, feed.total - feed.games.length)));

	const KIND_LABELS: Record<GameKind, () => string> = {
		all: m.arena_live_kind_all,
		human: m.arena_live_kind_human,
		bots: m.arena_live_kind_bots,
	};
	const RESULT_LABELS: Record<ResultFilter, () => string> = {
		any: m.arena_finished_result_any,
		white: m.arena_finished_result_white,
		black: m.arena_finished_result_black,
		draw: m.arena_finished_result_draw,
	};

	const fieldClass =
		'min-h-11 rounded-control border border-border-strong bg-surface px-3 text-sm text-content placeholder:text-content-muted focus-visible:focus-ring';
</script>

<svelte:head>
	<title>{m.arena_finished_meta_title()}</title>
	<meta name="description" content={m.arena_finished_meta_description()} />
</svelte:head>

<div class="flex flex-col gap-5">
	<ArenaHead current="finished" />

	{#if !live}
		<p class="m-0 text-content-muted">{m.arena_off()}</p>
	{:else}
		<div class="flex flex-wrap items-center gap-x-4 gap-y-3">
			<div
				role="group"
				aria-label={m.arena_finished_kind_label()}
				class="-mx-1 flex gap-2 overflow-x-auto px-1 py-1"
			>
				{#each GAME_KINDS as option (option)}
					<Chip
						pressed={filters.kind === option}
						class="shrink-0"
						onclick={() => set({ kind: option })}
					>
						{KIND_LABELS[option]()}
					</Chip>
				{/each}
			</div>
			<div class="flex flex-1 flex-wrap items-center justify-end gap-3">
				<label class="min-w-40 flex-1 sm:max-w-56">
					<span class="sr-only">{m.arena_live_search()}</span>
					<input
						type="search"
						value={filters.query}
						oninput={(event) => search(event.currentTarget.value)}
						placeholder={m.arena_live_search()}
						class="w-full {fieldClass}"
					/>
				</label>
				<label>
					<span class="sr-only">{m.arena_live_speed()}</span>
					<select
						value={filters.speed}
						onchange={(event) => set({ speed: event.currentTarget.value as SpeedFilter })}
						class="cursor-pointer font-semibold {fieldClass}"
					>
						<option value="any">{m.arena_live_speed_any()}</option>
						{#each RATING_CATEGORY_ORDER as category (category)}
							<option value={category}>{RATING_CATEGORY_LABELS[category]}</option>
						{/each}
					</select>
				</label>
				<label>
					<span class="sr-only">{m.arena_finished_result()}</span>
					<select
						value={filters.result}
						onchange={(event) => set({ result: event.currentTarget.value as ResultFilter })}
						class="cursor-pointer font-semibold {fieldClass}"
					>
						{#each RESULT_FILTERS as option (option)}
							<option value={option}>{RESULT_LABELS[option]()}</option>
						{/each}
					</select>
				</label>
			</div>
		</div>

		{#if feed.unavailable}
			<div class="flex flex-wrap items-center gap-3">
				<p class="m-0 text-sm text-danger" role="alert">{m.arena_unavailable()}</p>
				{#if !feed.loaded}
					<Button onclick={read}>{m.arena_finished_retry()}</Button>
				{/if}
			</div>
		{/if}

		{#if !feed.loaded}
			{#if !feed.unavailable}
				<p class="m-0 flex items-center gap-2 text-sm text-content-muted" role="status">
					<Spinner />
					{m.arena_finished_loading()}
				</p>
			{/if}
		{:else if feed.games.length === 0}
			<div class="flex flex-col items-start gap-3 py-4">
				<p class="m-0 text-content-muted">
					{filtered ? m.arena_finished_no_match() : m.arena_finished_none()}
				</p>
				{#if filtered}
					<Button onclick={() => set({ ...NO_FINISHED_FILTERS })}>{m.arena_live_clear()}</Button>
				{/if}
			</div>
		{:else}
			<ArenaFinishedGames games={feed.games} />

			<div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
				<p class="m-0 text-sm text-content-muted tabular-nums" role="status">
					{feed.windowDays === null
						? m.arena_finished_showing_plain({
								shown: feed.games.length,
								total: formatWholeNumber(feed.total),
							})
						: m.arena_finished_showing({
								shown: feed.games.length,
								total: formatWholeNumber(feed.total),
								days: feed.windowDays,
							})}
				</p>
				{#if feed.hasMore && more > 0}
					<Button onclick={() => void feed.more()} disabled={feed.loading}>
						{feed.loading
							? m.arena_finished_more_loading()
							: m.arena_finished_more({ count: more })}
					</Button>
				{/if}
			</div>
		{/if}
	{/if}

	<ArenaPlayBar />
</div>

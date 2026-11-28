<script lang="ts">
	// The filters of My games (#151, redrawn in #302): where a game was played, how it went, and
	// an opponent search that resolves to a `vs=` value.
	//
	// The address is the source of truth for all of it. This component only reads `filters` and
	// reports a proposed next `GamesFilters` through `onChange`; the page turns that into an
	// address. It is given a ready list of `options` instead of raw games and opponents, so
	// shaping that data stays in `gamesFilters.ts` (`opponentOptions`).
	//
	// `counts` puts the number of games beside each source. The page passes it only when the
	// numbers are exact, which is when no opponent is chosen.
	import { m } from '#lib/paraglide/messages.js';
	import {
		vsParamValue,
		type GamesFilters,
		type OpponentOption,
		type ResultFilter,
		type SourceFilter,
	} from '#lib/games/gamesFilters.js';
	import type { SourceCounts } from '#lib/games/gameRows.js';
	import Button from './ui/Button.svelte';
	import SegmentedControl from './ui/SegmentedControl.svelte';

	interface Props {
		filters: GamesFilters;
		options: OpponentOption[];
		counts?: SourceCounts | null;
		onChange: (next: GamesFilters) => void;
	}

	let { filters, options, counts = null, onChange }: Props = $props();

	const instanceId = $props.id();
	const searchId = `${instanceId}-opponent`;
	const listId = `${instanceId}-opponents`;

	let searchText = $state('');

	const hasActiveFilters = $derived(
		filters.vs !== null || filters.result !== null || filters.source !== null,
	);

	// A generic label instead of nothing: a bookmarked `vs=` can name an opponent the data that
	// is still loading has no option for yet.
	const selectedLabel = $derived.by(() => {
		if (!filters.vs) return null;
		const vs = filters.vs;
		return (
			options.find((option) => vsParamValue(option.vs) === vsParamValue(vs))?.label ??
			m.games_filter_opponent_selected()
		);
	});

	// A segmented control needs a value for "no filter".
	type SourceChoice = SourceFilter | 'all';
	type ResultChoice = ResultFilter | 'any';

	const counted = (label: string, count: number | undefined) =>
		count === undefined ? label : m.games_filter_counted({ label, count });

	const sources = $derived<{ value: SourceChoice; label: string }[]>([
		{ value: 'all', label: counted(m.games_filter_source_all(), counts?.all) },
		{ value: 'lobby', label: counted(m.games_filter_source_online(), counts?.online) },
		{ value: 'device', label: counted(m.games_filter_source_device(), counts?.device) },
	]);
	const results: { value: ResultChoice; label: string }[] = [
		{ value: 'any', label: m.games_filter_result_any() },
		{ value: 'win', label: m.games_filter_result_won() },
		{ value: 'loss', label: m.games_filter_result_lost() },
		{ value: 'draw', label: m.games_filter_result_drawn() },
	];

	function selectOpponent(): void {
		const match = options.find((option) => option.label === searchText);
		if (!match) return;
		onChange({ ...filters, vs: match.vs });
		searchText = '';
	}
</script>

<div class="flex flex-wrap items-center gap-x-4 gap-y-3">
	<SegmentedControl
		label={m.games_filter_source()}
		options={sources}
		value={filters.source ?? 'all'}
		onchange={(choice) => onChange({ ...filters, source: choice === 'all' ? null : choice })}
		class="shrink-0 max-sm:w-full"
	/>
	<SegmentedControl
		label={m.games_filter_result()}
		options={results}
		value={filters.result ?? 'any'}
		onchange={(choice) => onChange({ ...filters, result: choice === 'any' ? null : choice })}
		class="shrink-0 max-sm:w-full"
	/>

	<div class="flex min-w-56 flex-1 items-center gap-2">
		<label for={searchId} class="sr-only">{m.games_filter_opponent()}</label>
		{#if filters.vs}
			<output
				id={searchId}
				class="flex min-h-11 min-w-0 flex-1 items-center truncate rounded-control border border-border-strong bg-surface-hover px-3.5 font-semibold text-content"
			>
				{selectedLabel}
			</output>
			<Button onclick={() => onChange({ ...filters, vs: null })}>
				{m.games_filter_opponent_clear()}
			</Button>
		{:else}
			<input
				id={searchId}
				type="search"
				list={listId}
				bind:value={searchText}
				onchange={selectOpponent}
				placeholder={m.games_filter_opponent_placeholder()}
				class="min-h-11 w-full min-w-0 rounded-control border border-border-strong bg-surface px-3.5 text-content focus-visible:focus-ring"
			/>
			<datalist id={listId}>
				{#each options as option (vsParamValue(option.vs))}
					<option value={option.label}></option>
				{/each}
			</datalist>
		{/if}
	</div>

	{#if hasActiveFilters}
		<Button onclick={() => onChange({ vs: null, result: null, source: null })}>
			{m.games_filter_reset()}
		</Button>
	{/if}
</div>

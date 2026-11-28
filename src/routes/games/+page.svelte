<script lang="ts">
	// My games: every game the visitor has played, the ones the server recorded and the ones
	// saved on this device, as one list (#302). Each row leads to the replay of its game.
	//
	// The two sources stay two sources underneath. The list of device games is whole and local;
	// the list of server games arrives a page at a time and is narrowed by the server. What this
	// page adds is one row model for both (`gameRows`) and one set of filters over them.
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import { localGamesStore } from '#lib/stores/localGamesStore.svelte.js';
	import { myGamesStore, playerGamesStore } from '#lib/stores/playerGamesStore.svelte.js';
	import {
		myOpponentsStore,
		playerOpponentsStore,
	} from '#lib/stores/playerOpponentsStore.svelte.js';
	import { authStore } from '#lib/authStore.svelte.js';
	import { isLiveEnabled } from '#lib/live/liveApi.js';
	import { mergeGameHistory } from '#lib/stores/gameHistoryMerge.js';
	import { paginateGameHistory } from '#lib/stores/gameHistoryPagination.js';
	import {
		parseGamesFilters,
		serverVsParam,
		filterLocalGames,
		liveGamesVisible,
		opponentOptions,
		computeHeadToHead,
		vsParamValue,
		type GamesFilters,
	} from '#lib/games/gamesFilters.js';
	import { gameRow, sourceCounts } from '#lib/games/gameRows.js';
	import { RESULT_LABEL, type GameResult } from '#lib/gameOutcome.js';
	import { totalGames } from '#lib/stats/playerRecord.js';
	import GamesFilterBar from '../../components/GamesFilterBar.svelte';
	import WdlBar from '../../components/WdlBar.svelte';
	import Button from '../../components/ui/Button.svelte';
	import Card from '../../components/ui/Card.svelte';
	import Tag from '../../components/ui/Tag.svelte';
	import { formatDate } from '../../utils/formatters';

	// "Show more" grows what is rendered by one page (#150).
	const PAGE_SIZE = 25;

	onMount(() => {
		void localGamesStore.load();
	});

	// Whose server-side history this page shows (#229, the same split /me makes in #226): the
	// signed-in account's union — its own games plus every claimed guest, merged server-side —
	// or this browser's guest record. Both the games list and the opponent data (filter options,
	// head-to-head, totals) must draw from the SAME identity, or the filter offers opponents
	// whose games the list cannot show.
	const signedIn = $derived(authStore.status === 'signed-in');
	const gamesStore = $derived(signedIn ? myGamesStore : playerGamesStore);
	const opponentsStore = $derived(signedIn ? myOpponentsStore : playerOpponentsStore);

	// The session resolves asynchronously, so opponents load on the SETTLED status (matching /me):
	// fetching the guest aggregate during 'loading' would flash guest data at a signed-in player.
	$effect(() => {
		if (authStore.status === 'signed-in') void myOpponentsStore.load();
		else if (authStore.status !== 'loading') void playerOpponentsStore.load();
	});

	// The query string is the source of truth for every filter (#151) — shareable, back-button
	// friendly. Re-parsed reactively; a filter-only navigation never remounts this page (same
	// route), so this is the only thing that notices the change.
	const filters = $derived(parseGamesFilters(page.url));

	// vs/result narrow the *live* half on the server (#173) — never client-side over an
	// already-fetched page, which would break pagination (sparse pages, wrong hasMore). `source`
	// alone never needs a new request (the server has no notion of it), so this only reloads when
	// the server-relevant signature actually changed — a bare $effect over `filters` would
	// over-fire on every source-only change. reset() discards a request from before the change if
	// it lands after the new one (the store's own guard). The identity is part of the signature
	// (#229): the fetch waits for the session to settle instead of loading guest games it would
	// immediately throw away, and a runtime sign-out re-fires it against the guest store.
	let lastServerFilterKey: string | null = null;
	$effect(() => {
		if (authStore.status === 'loading') return;
		const store = gamesStore;
		const vs = serverVsParam(filters.vs);
		const result = filters.result ?? undefined;
		const key = `${signedIn ? 'me' : 'guest'}|${vs ?? ''}|${result ?? ''}`;
		if (key === lastServerFilterKey) return;
		lastServerFilterKey = key;
		store.reset();
		void store.load({ vs, result });
	});

	// A newly filtered (or unfiltered) view starts its own reveal progress from the top — including
	// a source-only change, which the effect above deliberately does NOT refetch for.
	let renderCap = $state(PAGE_SIZE);
	$effect(() => {
		void filters;
		renderCap = PAGE_SIZE;
	});

	function updateFilters(next: GamesFilters): void {
		const params = new URLSearchParams();
		if (next.vs) params.set('vs', vsParamValue(next.vs));
		if (next.result) params.set('result', next.result);
		if (next.source) params.set('source', next.source);
		const query = params.toString();

		void goto(query ? resolve(`games?${query}`) : resolve('games'), {
			reset: false,
		});
	}

	const noFilters: GamesFilters = { vs: null, result: null, source: null };
	const hasActiveFilters = $derived(
		filters.vs !== null || filters.result !== null || filters.source !== null,
	);

	// The local list (IndexedDB, near-instant) governs the loading/empty gates below, unchanged
	// from before live games were added: it must render promptly regardless of play-api's health,
	// so nothing here waits on the network fetch. A guest with live games but no local ones may
	// briefly see the empty state until that fetch resolves a moment later — a narrow, self-correcting
	// tradeoff in favour of never blocking the local list on network I/O.
	const filteredLocal = $derived(filterLocalGames(localGamesStore.games, filters));
	const showLive = $derived(liveGamesVisible(filters));
	const effectiveLive = $derived(showLive ? gamesStore.games : []);
	// A live fetch failure releases the boundary (see gameHistoryPagination.ts: nothing should stay
	// stuck behind a boundary that can never resolve further) but must NOT also hide "Show more" —
	// the server may genuinely still have more once the guest retries, and canFetchMore (below,
	// ungated by error) is what keeps that retry path alive instead of forcing a full page reload.
	const boundaryHasMore = $derived(showLive && !gamesStore.error && gamesStore.hasMore);
	const canFetchMore = $derived(showLive && gamesStore.hasMore);
	const history = $derived(mergeGameHistory(filteredLocal, effectiveLive));
	const paginated = $derived(
		paginateGameHistory(history, effectiveLive, boundaryHasMore, renderCap, canFetchMore),
	);
	const rows = $derived(paginated.visible.map(gameRow));

	function showMore(): void {
		const needsFetch = paginated.needsFetch;
		renderCap += PAGE_SIZE;
		if (needsFetch) void gamesStore.loadMore();
	}

	const options = $derived(opponentOptions(localGamesStore.games, opponentsStore.opponents));

	// How many games each source holds. The online half comes from the opponents summary, so the
	// numbers exist only once that summary has arrived: a summary that is still loading or failed
	// is not "no online games". A build without a play server has no online half at all, and its
	// zero is exact.
	const totals = $derived(sourceCounts(localGamesStore.games.length, opponentsStore.opponents));
	const totalsKnown = $derived(
		localGamesStore.loaded && (opponentsStore.loaded || !isLiveEnabled()),
	);
	// Beside the sources they are exact only without an opponent: neither half is narrowed by `vs`.
	const counts = $derived(filters.vs === null && totalsKnown ? totals : null);

	// The head-to-head summary shown above the list when `vs=` is active — always the true overall
	// record against that opponent, deliberately unaffected by result/source (see
	// computeHeadToHead's own doc comment for why).
	const headToHead = $derived(
		computeHeadToHead(
			filters.vs,
			localGamesStore.games,
			opponentsStore.opponents,
			gamesStore.games,
			showLive,
		),
	);

	// "Showing X of N" only when N is exact: a specific opponent (the same total the head-to-head
	// card already shows), or no filters at all (every local game plus the guest's whole lobby
	// total, #174). A result/source-only filter has no cheap exact denominator, so the line just
	// shows a bare count rather than a misleading mismatched one.
	const totalMatchingFilters = $derived.by(() => {
		if (filters.vs) return headToHead ? totalGames(headToHead.counts) : null;
		if (hasActiveFilters || !totalsKnown) return null;
		return totals.all;
	});

	// The result is a word in every row; the colour only groups rows of the same kind.
	const RESULT_TONE: Record<GameResult, string> = {
		win: 'border-primary bg-primary text-primary-content',
		loss: 'border-border-strong bg-transparent text-content-muted',
		draw: 'border-surface-hover bg-surface-hover text-content',
		unknown: 'border-border bg-transparent text-content-muted',
	};
	// The columns need room for a name beside its tag and rating, so they start at the wide
	// breakpoint; a tablet keeps the compact row of a phone.
	const COLUMNS =
		'lg:grid lg:grid-cols-[5.5rem_minmax(0,1.5fr)_minmax(0,1.3fr)_7rem_7.5rem_9.5rem_1.25rem] lg:gap-x-4';
</script>

<section class="flex flex-col gap-5">
	<header class="flex flex-col gap-1.5">
		<p class="m-0 text-xs font-bold tracking-widest text-content-muted uppercase">
			{m.games_eyebrow()}
		</p>
		<h1
			class="m-0 font-display text-4xl leading-tight font-normal tracking-tight text-content md:text-5xl"
		>
			{m.games_heading()}
		</h1>
		<p class="m-0 text-content-muted md:text-lg">
			{counts && counts.all > 0
				? m.games_lead_totals({ online: counts.online, device: counts.device })
				: m.games_lead()}
		</p>
	</header>

	<GamesFilterBar {filters} {options} {counts} onChange={updateFilters} />

	{#if headToHead}
		{@const played = totalGames(headToHead.counts)}
		<Card
			as="section"
			aria-labelledby="games-h2h"
			class="flex flex-wrap items-center gap-x-7 gap-y-3"
		>
			<div class="min-w-48 flex-1">
				<p class="m-0 text-xs font-bold tracking-widest text-content-muted uppercase">
					{m.games_h2h_label()}
				</p>
				<h2 id="games-h2h" class="m-0 mt-1 flex items-center gap-2 text-lg font-bold text-content">
					{m.games_h2h_title({ name: headToHead.label })}
					{#if headToHead.isBot}<Tag>{m.games_row_bot()}</Tag>{/if}
				</h2>
			</div>
			<div class="flex min-w-64 flex-2 flex-col gap-2">
				<WdlBar counts={headToHead.counts} />
				<p class="m-0 text-content-muted tabular-nums">
					{m.games_h2h_record({
						wins: headToHead.counts.wins,
						losses: headToHead.counts.losses,
						draws: headToHead.counts.draws,
					})} · {m.games_h2h_games({ count: played })}
				</p>
			</div>
		</Card>
	{/if}

	<!-- Above the branches below, not inside the non-empty one: a visitor whose device list is
	     empty but who HAS played online must still be told the online list failed, not shown a
	     bare "you have not played any games yet" that contradicts what they know. -->
	{#if gamesStore.error}
		<p role="alert" class="m-0 rounded-card border border-danger/30 bg-danger/10 p-3 text-danger">
			{m.games_error_online()}
		</p>
	{/if}

	{#if !localGamesStore.loaded && !localGamesStore.error}
		<div class="flex flex-col gap-2" aria-busy="true">
			{#each Array.from({ length: 6 }) as _, i (i)}
				<div class="h-14 animate-pulse rounded-card border border-border bg-surface"></div>
			{/each}
		</div>
	{:else if localGamesStore.error && history.length === 0}
		<p role="alert" class="m-0 rounded-card border border-danger/30 bg-danger/10 p-5 text-danger">
			{m.games_error_device({ error: localGamesStore.error })}
		</p>
	{:else if history.length === 0}
		<Card padding="lg" class="flex flex-col items-center gap-3 text-center">
			{#if hasActiveFilters}
				<p class="m-0 text-content-muted">{m.games_empty_filtered()}</p>
				<Button variant="primary" onclick={() => updateFilters(noFilters)}>
					{m.games_filter_reset()}
				</Button>
			{:else}
				<p class="m-0 text-content-muted">{m.games_empty()}</p>
				<Button variant="primary" href={resolve('/play')}>{m.games_empty_play()}</Button>
			{/if}
		</Card>
	{:else}
		{#if localGamesStore.error}
			<p role="alert" class="m-0 rounded-card border border-danger/30 bg-danger/10 p-3 text-danger">
				{m.games_error_device_refresh({ error: localGamesStore.error })}
			</p>
		{/if}

		<Card as="section" padding="none" aria-label={m.games_list_label()} class="overflow-hidden">
			<!-- The head names the columns for the eye. Each row reads itself out in full instead. -->
			<div
				aria-hidden="true"
				class="hidden min-h-11 items-center bg-surface-hover px-5 text-xs font-bold tracking-widest text-content-muted uppercase {COLUMNS}"
			>
				<span>{m.games_col_result()}</span>
				<span>{m.games_col_opponent()}</span>
				<span>{m.games_col_summary()}</span>
				<span>{m.games_col_kind()}</span>
				<span>{m.games_col_speed()}</span>
				<span>{m.games_col_played()}</span>
				<span></span>
			</div>
			<ul class="m-0 list-none p-0">
				{#each rows as row (row.key)}
					{@const date = formatDate(row.playedAt)}
					<li class="border-t border-border first:border-t-0 lg:first:border-t">
						<a
							href={resolve(row.replay.route, { id: row.replay.id })}
							aria-label={m.games_row_open({
								result: RESULT_LABEL[row.result],
								opponent: row.opponent,
								summary: row.summary,
								kind: row.kind,
								speed: row.speed,
								date,
							})}
							class="flex min-h-17 items-center gap-3 px-3.5 py-2 text-content no-underline transition-colors hover:bg-surface-hover focus-visible:focus-ring lg:min-h-15 lg:px-5 {COLUMNS}"
						>
							<span>
								<span
									class="inline-flex min-w-14 items-center justify-center rounded-lg border px-2.5 py-0.5 text-sm font-bold {RESULT_TONE[
										row.result
									]}"
								>
									{RESULT_LABEL[row.result]}
								</span>
							</span>
							<span class="flex min-w-0 flex-1 flex-col lg:flex-row lg:items-center lg:gap-2">
								<span class="flex min-w-0 items-center gap-2">
									<span class="truncate">
										<span class="text-content-muted">{m.games_row_vs()}</span>
										<strong class="font-semibold">{row.opponent}</strong>
									</span>
									{#if row.bot}<Tag class="max-xl:hidden">{m.games_row_bot()}</Tag>{/if}
									{#if row.rating !== undefined}
										<span class="shrink-0 text-content-muted tabular-nums max-xl:hidden">
											{Math.round(row.rating)}
										</span>
									{/if}
								</span>
								<span class="truncate text-sm text-content-muted lg:hidden">
									{row.kind} · {row.speed} · {date}
								</span>
							</span>
							<span class="truncate text-content-muted max-lg:hidden">{row.summary}</span>
							<span class="flex min-w-0 flex-col max-lg:hidden">
								<span class="truncate text-sm font-semibold">{row.kind}</span>
								{#if row.note}
									<span class="truncate text-xs text-content-muted">{row.note}</span>
								{/if}
							</span>
							<span class="truncate text-content-muted max-lg:hidden">{row.speed}</span>
							<span class="truncate text-content-muted tabular-nums max-lg:hidden">{date}</span>
							<svg
								class="shrink-0 text-content-muted"
								width="18"
								height="18"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								stroke-width="2"
								stroke-linecap="round"
								stroke-linejoin="round"
								aria-hidden="true"
							>
								<path d="M9 6l6 6-6 6" />
							</svg>
						</a>
					</li>
				{/each}
			</ul>
		</Card>

		<div class="flex flex-wrap items-center justify-between gap-3">
			<p role="status" class="m-0 text-content-muted tabular-nums">
				{totalMatchingFilters !== null
					? m.games_showing_of({ shown: rows.length, total: totalMatchingFilters })
					: m.games_showing({ shown: rows.length })}
			</p>
			{#if paginated.canShowMore}
				<Button onclick={showMore} disabled={gamesStore.loading}>
					{gamesStore.loading ? m.games_loading() : m.games_show_more({ count: PAGE_SIZE })}
				</Button>
			{/if}
		</div>
	{/if}
</section>

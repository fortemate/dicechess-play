<script lang="ts">
	// A record as four tiles: played, won, lost, drawn (#301). Each outcome carries its share of
	// the games as a number, so nothing is told by colour. Used for the online record and for the
	// record of this device on the account page.
	import { m } from '#lib/paraglide/messages.js';
	import { outcomeShares, totalGames, type OutcomeCounts } from '#lib/stats/playerRecord.js';

	let { counts }: { counts: OutcomeCounts } = $props();

	const shares = $derived(outcomeShares(counts));
	const percent = (share: number) => `${Math.round(share * 100)}%`;
	const tiles = $derived([
		{
			label: m.profile_account_tile_played(),
			value: totalGames(counts),
			note: m.profile_account_tile_games(),
		},
		{ label: m.profile_account_tile_won(), value: counts.wins, note: percent(shares.win) },
		{ label: m.profile_account_tile_lost(), value: counts.losses, note: percent(shares.loss) },
		{ label: m.profile_account_tile_drawn(), value: counts.draws, note: percent(shares.draw) },
	]);
</script>

<dl class="m-0 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
	{#each tiles as tile (tile.label)}
		<div class="flex flex-col rounded-xl bg-surface-hover px-4 py-3">
			<dt class="text-xs font-bold tracking-wider text-content-muted uppercase">{tile.label}</dt>
			<dd class="m-0 flex flex-col">
				<span class="text-2xl font-bold text-content tabular-nums">{tile.value}</span>
				<span class="text-sm text-content-muted tabular-nums">{tile.note}</span>
			</dd>
		</div>
	{/each}
</dl>

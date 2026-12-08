<script lang="ts">
	// The replay of a game saved on this device, drawn by the shared replay view (#303). The
	// sibling route `/replay/[id]` shows a game on the server through the same view.
	//
	// A game on the device was played by its visitor against a bot that runs in the browser. It
	// is not rated, its dice were not committed to by a server, and it has no public address, so
	// this page has no rating lines, no fairness card and nothing to share. It says instead that
	// the game lives in this browser only.
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocalGame, type LocalGameRecord } from '#lib/localGamesDB.js';
	import { reconstructHistoryMap } from '#lib/history/reconstructHistory.js';
	import { botAlgorithm, botLabel } from '#lib/bots.js';
	import { endReasonLabel } from '#lib/gameOutcome.js';
	import { gameRulesLabel } from '#lib/live/gameRulesLabel.js';
	import { challengeQuery } from '#lib/live/watching.js';
	import { buildTurnBlocks } from '#lib/playWithBot/turnBlocks.js';
	import { deviceClock, deviceHeadline, turnCount } from '#lib/replay/replayView.js';
	import ReplayView from '../../../components/ReplayView.svelte';
	import Button from '../../../components/ui/Button.svelte';
	import Card from '../../../components/ui/Card.svelte';
	import Tag from '../../../components/ui/Tag.svelte';
	import { formatDate } from '../../../utils/formatters';

	let loading = $state(true);
	let record = $state<LocalGameRecord | null>(null);

	// Re-fetch when the id changes: SvelteKit reuses this component instance when
	// navigating between two /games/[id] pages, so onMount would leave stale data.
	$effect(() => {
		const id = page.params.id;
		if (!id) {
			record = null;
			loading = false;
			return;
		}

		let active = true;
		loading = true;
		getLocalGame(id).then((rec) => {
			if (!active) return;
			record = rec ?? null;
			loading = false;
		});

		return () => {
			active = false;
		};
	});

	const reconstructed = $derived(
		record ? reconstructHistoryMap(record.moves_history ?? [], record.game_rules) : null,
	);
	const blocks = $derived(
		buildTurnBlocks(reconstructed?.historyMap ?? {}, reconstructed?.maxMoveIndex ?? 0),
	);
</script>

{#if loading}
	<!-- One heading in every state; a loaded game names its players instead. -->
	<h1 class="sr-only">{m.nav_heading_game()}</h1>
	<div class="h-[480px] animate-pulse rounded-card border border-border bg-surface"></div>
{:else if !record}
	<h1 class="sr-only">{m.nav_heading_game()}</h1>
	<Card padding="lg" class="mx-auto flex w-full max-w-xl flex-col items-center gap-3 text-center">
		<p class="m-0 font-bold text-content">{m.games_replay_not_on_device()}</p>
		<Button href={resolve('/games')}>{m.games_replay_to_games()}</Button>
	</Card>
{:else}
	{@const game = record}
	{@const opponent = botLabel(game.bot_id)}
	{@const playedBlack = game.player_color === 'BLACK'}
	{@const you = { name: m.games_replay_you(), bot: false }}
	{@const bot = { name: opponent, bot: true }}
	{@const reason = endReasonLabel(game.end_reason)}
	{@const turns = (reconstructed?.maxMoveIndex ?? 0) > 0 ? turnCount(blocks) : 0}
	{@const meta = m.games_replay_meta_device({ opponent, date: formatDate(game.start_time) })}
	{@const rulesLabel = gameRulesLabel(game.game_rules)}
	<ReplayView
		backHref={resolve('/games')}
		backLabel={m.games_replay_back()}
		white={{ ...(playedBlack ? bot : you), sub: m.common_seat_white() }}
		black={{ ...(playedBlack ? you : bot), sub: m.common_seat_black() }}
		meta={rulesLabel ? `${rulesLabel} · ${meta}` : meta}
		historyMap={reconstructed?.historyMap ?? {}}
		maxMoveIndex={reconstructed?.maxMoveIndex ?? 0}
		showStartingPosition={game.game_rules !== undefined}
		orientation={playedBlack ? 'black' : 'white'}
		gameKey={game.id}
	>
		{#snippet result()}
			<Card
				as="section"
				raised
				padding="lg"
				aria-labelledby="replay-result"
				class="flex flex-col gap-3"
			>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<p class="m-0 text-xs font-bold tracking-widest text-content-muted uppercase">
						{m.games_replay_result()}
					</p>
					<Tag>{m.games_replay_practice()}</Tag>
				</div>
				<div>
					<h2 id="replay-result" class="m-0 text-2xl leading-tight font-bold text-content">
						{deviceHeadline(game)}
					</h2>
					{#if reason}
						<p class="m-0 mt-1 text-content-muted">{reason}</p>
					{/if}
				</div>
				<dl class="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 tabular-nums">
					<dt class="text-content-muted">{m.games_replay_fact_played()}</dt>
					<dd class="m-0 font-semibold text-content">{formatDate(game.start_time)}</dd>
					<dt class="text-content-muted">{m.games_replay_fact_opponent()}</dt>
					<dd class="m-0 font-semibold text-content">{opponent}</dd>
					<dt class="text-content-muted">{m.games_replay_fact_clock()}</dt>
					<dd class="m-0 font-semibold text-content">{deviceClock(game)}</dd>
					{#if turns > 0}
						<dt class="text-content-muted">{m.games_replay_fact_length()}</dt>
						<dd class="m-0 font-semibold text-content">{m.games_replay_turns({ count: turns })}</dd>
					{/if}
				</dl>
				<p class="m-0 rounded-xl bg-surface-hover p-3 text-sm text-content">
					{m.games_replay_device_note()}
				</p>
				<Button
					variant="primary"
					block
					href="{resolve('/play')}{challengeQuery(botAlgorithm(game.bot_id))}"
				>
					{m.games_replay_play_again({ name: opponent })}
				</Button>
			</Card>
		{/snippet}
	</ReplayView>
{/if}

<script lang="ts">
	// The replay of a game on the server (play-api #178), fed by GET /games/{id}/history and
	// drawn by the shared replay view (#303). The sibling route `/games/[id]` shows a game saved
	// on the device through the same view.
	//
	// The history is neutral: it carries no requester identity (see historyApi.ts), so the page
	// has no "my" side. White is at the bottom when it opens, the visitor may turn the board
	// round, and the result names the winner instead of saying "you".
	//
	// Nothing about ratings is computed here. The kind of the game and each side's rating change
	// come from the server through `GameRatingContext` and `GameRatingResult`.
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { isLiveEnabled } from '#lib/live/liveApi.js';
	import { fetchGameHistory, type GameHistory } from '#lib/live/historyApi.js';
	import { gameRulesLabel } from '#lib/live/gameRulesLabel.js';
	import { getContinuation } from '#lib/live/continuationApi.js';
	import { resolveChainHead } from '#lib/live/continuationChain.js';
	import { SPECTATE_PARAM } from '#lib/live/seatLink.js';
	import { timeControlTerms } from '#lib/live/timeControls.js';
	import { challengeQuery } from '#lib/live/watching.js';
	import { reconstructServerHistory } from '#lib/history/reconstructServerHistory.js';
	import { terminationLabel as getTerminationLabel } from '#lib/gameOutcome.js';
	import { m } from '#lib/paraglide/messages.js';
	import { buildTurnBlocks } from '#lib/playWithBot/turnBlocks.js';
	import { botSeats, serverHeadline, serverSide, turnCount } from '#lib/replay/replayView.js';
	import GameRatingContext from '../../../components/GameRatingContext.svelte';
	import GameRatingResult from '../../../components/GameRatingResult.svelte';
	import ReplayView from '../../../components/ReplayView.svelte';
	import Button from '../../../components/ui/Button.svelte';
	import Card from '../../../components/ui/Card.svelte';
	import { formatDate } from '../../../utils/formatters';

	let loading = $state(true);
	let history = $state<GameHistory | null>(null);
	let ratingDomain = $state<string | null | undefined>(undefined);
	// Distinct from `history === null` after loading: `notFound` is the explicit "history
	// unavailable" state (an unknown id, or a known game with no archive row — pre-archive history,
	// never backfilled); `error` is everything else (network, 5xx) and gets its own banner, per the
	// games-list error-banner convention (#148).
	let notFound = $state(false);
	let failed = $state(false);
	// Which value's Copy button most recently succeeded, so each shows its own feedback.
	let copiedField = $state<string | null>(null);
	// The address of this replay: null until asked for, 'copied' once on the clipboard, and the
	// address itself when the clipboard refused, so the visitor can copy it by hand.
	let shared = $state<null | 'copied' | { link: string }>(null);

	$effect(() => {
		const id = page.params.id;
		if (!id || !isLiveEnabled()) {
			history = null;
			loading = false;
			return;
		}

		let active = true;
		loading = true;
		ratingDomain = undefined;
		notFound = false;
		failed = false;
		shared = null;

		fetchGameHistory(id)
			.then((result) => {
				if (!active) return;
				history = result;
				notFound = result === null;
				loading = false;
			})
			.catch(() => {
				if (!active) return;
				failed = true;
				loading = false;
			});

		return () => {
			active = false;
		};
	});

	// Archive entry is exact-game mode by contract (rematch-v1 / #106): this URL always shows THIS
	// game and never redirects to a rematch, however far the pair has played on since. What it does
	// offer is the explicit way forward — one bounded public chain walk on load, and a link the
	// visitor chooses to take. Failures stay silent: the replay is the point of the page.
	let continuationId = $state<string | null>(null);
	$effect(() => {
		const id = page.params.id;
		continuationId = null;
		if (!id || !isLiveEnabled()) return;

		let active = true;
		void resolveChainHead(id, getContinuation).then((resolution) => {
			if (active && resolution.gameId !== id) continuationId = resolution.gameId;
		});
		return () => {
			active = false;
		};
	});

	// Explicit spectator mode, like every other entry into a chain: watching a game whose players
	// you are not must never restore a seat, not even from an account cookie.
	const continuationHref = $derived(
		continuationId ? `${resolve('/live/[id]', { id: continuationId })}?${SPECTATE_PARAM}=1` : null,
	);

	const reconstructed = $derived(
		history
			? reconstructServerHistory(history.initialDfen, history.turns, history.gameRules)
			: null,
	);

	const blocks = $derived(
		buildTurnBlocks(reconstructed?.historyMap ?? {}, reconstructed?.maxMoveIndex ?? 0),
	);

	const white = $derived(serverSide(history?.players.white, m.common_seat_white()));
	const black = $derived(serverSide(history?.players.black, m.common_seat_black()));
	const challenges = $derived(botSeats(white, black));

	// Only a registered person has a public profile; a bot's lives at another route and a
	// nameless seat has none.
	const profileHref = (seat: 'white' | 'black'): string | undefined => {
		const face = history?.players[seat];
		return face?.kind === 'Human' && face.name
			? resolve('/players/[nickname]', { nickname: face.name })
			: undefined;
	};

	// `commit` is meant to always be present (published at game creation, never itself secret) — but
	// the archive computes it independently of the reveal gate (see play-api's GameArchive), so a
	// malformed stored server seed could in principle leave it null even when seed/clientSeeds are
	// populated. Requiring it here too means the page never claims a commitment was published
	// when it wasn't.
	const fairness = $derived(history?.fairness ?? null);
	const revealed = $derived(
		fairness?.commit && fairness.seed && fairness.clientSeeds
			? { commit: fairness.commit, seed: fairness.seed, seeds: fairness.clientSeeds }
			: null,
	);

	async function copyValue(field: string, value: string) {
		if (!navigator.clipboard) return;
		try {
			await navigator.clipboard.writeText(value);
			copiedField = field;
			setTimeout(() => {
				if (copiedField === field) copiedField = null;
			}, 1500);
		} catch {
			// Clipboard write was blocked/rejected; the value stays selectable for manual copy.
		}
	}

	async function share() {
		// The address of a replay carries no seat token: it is the public link of the game.
		const link = window.location.href;
		try {
			if (!navigator.clipboard) throw new Error('no clipboard');
			await navigator.clipboard.writeText(link);
			shared = 'copied';
		} catch {
			shared = { link };
		}
	}
</script>

{#snippet message(text: string, detail?: string)}
	<!-- The page has one heading in every state; a loaded game names its players instead. -->
	<h1 class="sr-only">{m.nav_heading_replay()}</h1>
	<Card padding="lg" class="mx-auto flex w-full max-w-xl flex-col items-center gap-3 text-center">
		<p class="m-0 font-bold text-content">{text}</p>
		{#if detail}
			<p class="m-0 text-content-muted">{detail}</p>
		{/if}
		<Button href={resolve('/games')}>{m.games_replay_to_games()}</Button>
	</Card>
{/snippet}

{#snippet copyable(label: string, field: string, value: string)}
	<div class="flex flex-wrap items-center gap-2">
		<dt class="w-full text-content-muted">{label}</dt>
		<dd class="m-0 flex min-w-0 flex-1 items-center gap-2">
			<code
				class="min-w-0 flex-1 truncate rounded-control border border-border bg-surface-hover px-2 py-2 text-content"
			>
				{value}
			</code>
			<Button
				aria-label={m.games_replay_copy_named({ what: label })}
				onclick={() => copyValue(field, value)}
			>
				<span aria-live="polite">
					{copiedField === field ? m.games_replay_copied() : m.games_replay_copy()}
				</span>
			</Button>
		</dd>
	</div>
{/snippet}

{#if !isLiveEnabled()}
	{@render message(m.games_replay_unavailable())}
{:else if failed}
	<h1 class="sr-only">{m.nav_heading_replay()}</h1>
	<p
		role="alert"
		class="m-0 rounded-card border border-danger/30 bg-danger/10 p-4 text-center text-danger"
	>
		{m.games_replay_error()}
	</p>
{:else if loading}
	<h1 class="sr-only">{m.nav_heading_replay()}</h1>
	<div class="h-[480px] animate-pulse rounded-card border border-border bg-surface"></div>
{:else if notFound}
	{@render message(m.games_replay_not_found(), m.games_replay_not_found_text())}
{:else if history}
	{@const game = history}
	{@const meta = m.games_replay_meta_online({
		kind: timeControlTerms(game.timeControl),
		date: formatDate(game.finishedAt),
	})}
	{@const rulesLabel = gameRulesLabel(game.gameRules)}
	<ReplayView
		backHref={resolve('/games')}
		backLabel={m.games_replay_back()}
		white={{ ...white, sub: m.common_seat_white(), href: profileHref('white') }}
		black={{ ...black, sub: m.common_seat_black(), href: profileHref('black') }}
		meta={rulesLabel ? `${rulesLabel} · ${meta}` : meta}
		historyMap={reconstructed?.historyMap ?? {}}
		maxMoveIndex={reconstructed?.maxMoveIndex ?? 0}
		gameKey={game.gameId}
	>
		{#snippet result()}
			<Card
				as="section"
				raised
				padding="lg"
				aria-labelledby="replay-result"
				class="flex flex-col gap-3"
			>
				<p class="m-0 text-xs font-bold tracking-widest text-content-muted uppercase">
					{m.games_replay_result()}
				</p>
				<div>
					<h2 id="replay-result" class="m-0 text-2xl leading-tight font-bold text-content">
						{serverHeadline(game.result, white, black)}
					</h2>
					<p class="m-0 mt-1 text-content-muted">{getTerminationLabel(game.termination)}</p>
				</div>
				<dl class="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 tabular-nums">
					<dt class="text-content-muted">{m.games_replay_fact_played()}</dt>
					<dd class="m-0 font-semibold text-content">{formatDate(game.finishedAt)}</dd>
					<dt class="text-content-muted">{m.games_replay_fact_speed()}</dt>
					<dd class="m-0 font-semibold text-content">{timeControlTerms(game.timeControl)}</dd>
					{#if turnCount(blocks) > 0 && (reconstructed?.maxMoveIndex ?? 0) > 0}
						<dt class="text-content-muted">{m.games_replay_fact_length()}</dt>
						<dd class="m-0 font-semibold text-content">
							{m.games_replay_turns({ count: turnCount(blocks) })}
						</dd>
					{/if}
				</dl>
				<GameRatingContext
					domain={ratingDomain}
					rated={game.rated}
					timeControl={game.timeControl}
					hasSeatRating={game.players.white.rating !== undefined ||
						game.players.black.rating !== undefined}
				/>
				<GameRatingResult gameId={game.gameId} onDomain={(domain) => (ratingDomain = domain)} />
				{#if continuationHref}
					<div class="flex flex-col gap-1 rounded-xl bg-surface-hover p-3">
						<p class="m-0 text-content">{m.games_replay_played_on()}</p>
						<!-- The path IS resolve()d (see continuationHref); the rule cannot trace it through the
						     query string that carries the explicit spectator marker. -->
						<!-- eslint-disable svelte/no-navigation-without-resolve -->
						<a
							href={continuationHref}
							class="inline-flex min-h-11 w-fit items-center font-bold text-primary underline focus-visible:focus-ring"
						>
							{m.games_replay_watch_current()}
						</a>
						<!-- eslint-enable svelte/no-navigation-without-resolve -->
					</div>
				{/if}
				<div class="flex flex-col gap-2.5">
					{#each challenges as bot, index (bot.name)}
						<Button
							variant={index === 0 ? 'primary' : 'secondary'}
							block
							href="{resolve('/play')}{challengeQuery(bot.name)}"
						>
							{m.games_replay_challenge({ name: bot.name })}
						</Button>
					{:else}
						<Button variant="primary" block href={resolve('/play')}>
							{m.games_replay_play()}
						</Button>
					{/each}
					<Button block onclick={share}>
						<span aria-live="polite">
							{shared === 'copied' ? m.game_watch_copied() : m.game_watch_share()}
						</span>
					</Button>
				</div>
				{#if shared && shared !== 'copied'}
					<label class="flex flex-col gap-1 text-sm text-content-muted">
						{m.game_watch_share_failed()}
						<input
							readonly
							value={shared.link}
							onfocus={(event) => event.currentTarget.select()}
							class="min-h-11 rounded-control border border-border-strong bg-surface px-3 font-mono text-content"
						/>
					</label>
				{/if}
			</Card>
		{/snippet}

		{#snippet extra()}
			<Card as="section" padding="lg" aria-labelledby="replay-fair" class="flex flex-col gap-2">
				<p class="m-0 text-xs font-bold tracking-widest text-content-muted uppercase">
					{m.games_replay_fair_label()}
				</p>
				{#if revealed}
					<h2 id="replay-fair" class="m-0 text-base font-bold text-content">
						{m.games_replay_fair_revealed()}
					</h2>
					<p class="m-0 text-sm text-content-muted">{m.games_replay_fair_revealed_text()}</p>
					<details>
						<summary
							class="flex min-h-11 w-fit cursor-pointer items-center font-bold text-primary focus-visible:focus-ring"
						>
							{m.games_replay_fair_show()}
						</summary>
						<dl class="m-0 mt-1 flex flex-col gap-3 font-mono text-xs">
							<div class="flex flex-col gap-1">
								<dt class="text-content-muted">{m.games_replay_fair_commit()}</dt>
								<dd class="m-0 break-all text-content">{revealed.commit}</dd>
							</div>
							{@render copyable(m.games_replay_fair_seed(), 'seed', revealed.seed)}
							{@render copyable(m.games_replay_fair_white(), 'whiteSeed', revealed.seeds.white)}
							{@render copyable(m.games_replay_fair_black(), 'blackSeed', revealed.seeds.black)}
						</dl>
					</details>
				{:else if fairness?.commit}
					<h2 id="replay-fair" class="m-0 text-base font-bold text-content">
						{m.games_replay_fair_pending()}
					</h2>
					<p class="m-0 text-sm text-content-muted">{m.games_replay_fair_pending_text()}</p>
				{:else}
					<h2 id="replay-fair" class="m-0 text-base font-normal text-content-muted">
						{m.games_replay_fair_unavailable()}
					</h2>
				{/if}
				<a
					href="https://bots.fortemate.com/provably-fair/"
					rel="external"
					class="inline-flex min-h-11 w-fit items-center font-bold text-primary underline focus-visible:focus-ring"
				>
					{m.games_replay_fair_how()}
				</a>
			</Card>
		{/snippet}
	</ReplayView>
{/if}

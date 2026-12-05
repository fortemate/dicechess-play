<script lang="ts">
	// The friend tab of Play (#258): three steps that say how a game by link works, and the
	// shared setup panel with "Create game".
	//
	// The creator goes straight to the board, where the invitation is shown (#256). A game by link
	// is casual because both seats are registered to the creator. The tab points at the open tables
	// for a rated game against a person.
	//
	// The third step says only what holds on every server: a server with play-api#334 holds the game
	// until the friend has joined (#276), an older one starts it a few seconds after it is created.
	import { resolve } from '$app/paths';
	import { createFriendGame, FRIEND_COLOR_VALUES, type FriendColor } from '#lib/live/friendGame.js';
	import { isLiveEnabled } from '#lib/live/liveApi.js';
	import type { GameRulesPresetId } from '#lib/live/liveTypes.js';
	import { timeControlChoices, timeControlPresets } from '#lib/live/timeControls.js';
	import { m } from '#lib/paraglide/messages.js';
	import GameSetupPanel from './GameSetupPanel.svelte';
	import Card from './ui/Card.svelte';

	let time = $state(0);
	let color = $state<FriendColor>('random');
	let chess960 = $state(false);
	let openingPawn = $state(false);
	let creating = $state(false);
	let error = $state<string | null>(null);
	const timeGroups = $derived(timeControlChoices());
	const variantId = $derived.by<GameRulesPresetId | undefined>(() => {
		if (chess960 && openingPawn) return 'opening-pawn-960';
		if (chess960) return 'dice-chess-960';
		if (openingPawn) return 'opening-pawn';
	});

	const steps = $derived([
		{ title: m.play_friend_step1_title(), text: m.play_friend_step1_text() },
		{ title: m.play_friend_step2_title(), text: m.play_friend_step2_text() },
		{ title: m.play_friend_step3_title(), text: m.play_friend_step3_text() },
	]);

	async function create() {
		if (creating) return;
		creating = true;
		error = null;
		try {
			// Full navigation: the board page connects fresh from the seat token in the address.
			// `creating` stays set on success, so the button cannot make a second game on the way.
			window.location.href = await createFriendGame(
				(timeControlPresets[time] ?? timeControlPresets[0]).value,
				color,
				location.origin,
				variantId,
			);
		} catch {
			// An unreachable server and a malformed answer mean the same to the player.
			error = m.play_friend_failed();
			creating = false;
		}
	}

	// A browser may bring this page back from its cache when the visitor returns from the board.
	function onPageShow(event: PageTransitionEvent) {
		if (event.persisted) creating = false;
	}
</script>

<svelte:window onpageshow={onPageShow} />

<div
	class="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1fr)_21.25rem] lg:items-start lg:gap-6"
>
	<Card as="section" padding="lg" aria-labelledby="play-friend-how" class="flex flex-col gap-4">
		<h2
			id="play-friend-how"
			class="m-0 text-xs font-bold tracking-widest text-content-muted uppercase"
		>
			{m.play_friend_how()}
		</h2>
		<ol class="m-0 flex list-none flex-col gap-4 p-0">
			{#each steps as step, index (index)}
				<li class="flex gap-3">
					<span
						aria-hidden="true"
						class="flex size-8 shrink-0 items-center justify-center rounded-full bg-surface-hover text-sm font-bold text-content"
					>
						{index + 1}
					</span>
					<div class="min-w-0">
						<p class="m-0 font-semibold text-content">{step.title}</p>
						<p class="m-0 text-sm text-content-muted">{step.text}</p>
					</div>
				</li>
			{/each}
		</ol>
		<div class="rounded-control bg-surface-hover px-4 py-3">
			<p class="m-0 font-semibold text-content">{m.play_friend_casual_title()}</p>
			<p class="m-0 text-sm text-content-muted">
				{m.play_friend_casual_text()}
				<!-- The path is resolved; the rule does not see through the query added to it. -->
				<!-- eslint-disable svelte/no-navigation-without-resolve -->
				<a
					href={`${resolve('/play')}?tab=table`}
					class="rounded font-semibold text-primary underline-offset-2 hover:underline focus-visible:focus-ring"
				>
					{m.play_friend_casual_link()}
				</a>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
			</p>
		</div>
	</Card>

	<Card
		as="section"
		raised
		padding="lg"
		aria-labelledby="play-friend-title"
		class="flex flex-col gap-4"
	>
		<div>
			<p class="m-0 text-xs font-bold tracking-widest text-content-muted uppercase">
				{m.play_friend_eyebrow()}
			</p>
			<h2 id="play-friend-title" class="m-0 text-2xl font-bold tracking-tight text-content">
				{m.play_friend_title()}
			</h2>
			<p class="m-0 text-sm text-content-muted">{m.play_friend_sub()}</p>
		</div>
		{#if isLiveEnabled()}
			<GameSetupPanel
				name="play-friend"
				{timeGroups}
				bind:time
				colorValues={FRIEND_COLOR_VALUES}
				bind:color
				rating="casual"
				actionLabel={m.play_friend_create()}
				busyLabel={m.play_friend_creating()}
				busy={creating}
				onstart={create}
				{error}
			>
				{#snippet extraChoices()}
					<fieldset disabled={creating} class="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
						<legend class="mb-1 p-0 text-xs font-bold tracking-widest text-content-muted uppercase">
							{m.play_friend_variant_legend()}
						</legend>
						<label
							class="grid min-h-11 cursor-pointer grid-cols-[auto_1fr] content-center items-start gap-x-2 py-1 text-sm text-content has-disabled:cursor-not-allowed"
						>
							<input
								type="checkbox"
								bind:checked={chess960}
								aria-labelledby="play-friend-chess960-label"
								aria-describedby="play-friend-chess960-description"
								class="mt-0.5 size-4 shrink-0 accent-primary focus-visible:focus-ring"
							/>
							<span id="play-friend-chess960-label">{m.play_friend_variant_chess960()}</span>
							<span
								id="play-friend-chess960-description"
								class="col-start-2 text-xs text-content-muted"
							>
								{m.play_friend_variant_chess960_description()}
							</span>
						</label>
						<label
							class="grid min-h-11 cursor-pointer grid-cols-[auto_1fr] content-center items-start gap-x-2 py-1 text-sm text-content has-disabled:cursor-not-allowed"
						>
							<input
								type="checkbox"
								bind:checked={openingPawn}
								aria-labelledby="play-friend-opening-pawn-label"
								aria-describedby="play-friend-opening-pawn-description"
								class="mt-0.5 size-4 shrink-0 accent-primary focus-visible:focus-ring"
							/>
							<span id="play-friend-opening-pawn-label">
								{m.play_friend_variant_opening_pawn()}
							</span>
							<span
								id="play-friend-opening-pawn-description"
								class="col-start-2 text-xs text-content-muted"
							>
								{m.play_friend_variant_opening_pawn_description()}
							</span>
						</label>
					</fieldset>
				{/snippet}
			</GameSetupPanel>
			<p class="m-0 text-center text-xs text-content-muted">{m.play_friend_note()}</p>
		{:else}
			<p class="m-0 text-sm text-content-muted">{m.play_live_off()}</p>
		{/if}
	</Card>
</div>

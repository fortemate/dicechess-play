<script lang="ts">
	// The account page (#301): who the visitor is on this site and what they have played.
	//
	// A guest is the default, and everything here works without an account: the player code that
	// is their identity, the record of the games on this device and their online record. Signing
	// in adds a nickname, ratings, linked player codes and the way to delete the account.
	//
	// The page is laid out as cards in two columns: identity, codes and appearance on the left,
	// the two records and the way to start over on the right. On a narrow screen they stack with
	// the identity and the code first.
	import { onMount, untrack } from 'svelte';
	import { resolve } from '$app/paths';
	import { localGamesStore } from '#lib/stores/localGamesStore.svelte.js';
	import {
		myOpponentsStore,
		playerOpponentsStore,
	} from '#lib/stores/playerOpponentsStore.svelte.js';
	import { getGuestId, setGuestId, resetGuestId } from '#lib/ingest/guestIdentity.js';
	import { isLiveEnabled } from '#lib/live/liveApi.js';
	import { toastStore } from '#lib/toastStore.svelte.js';
	import { m } from '#lib/paraglide/messages.js';
	import { buildPlayerRecord, totalGames } from '#lib/stats/playerRecord.js';
	import { aggregateOpponents, opponentLabel, opponentVsQuery } from '#lib/stats/lobbyRecord.js';
	import { vsParamValue } from '#lib/games/gamesFilters.js';
	import AccountPanel from '../../components/AccountPanel.svelte';
	import GuestLinkPanel from '../../components/GuestLinkPanel.svelte';
	import DeleteAccountPanel from '../../components/DeleteAccountPanel.svelte';
	import RecordTiles from '../../components/RecordTiles.svelte';
	import Button from '../../components/ui/Button.svelte';
	import Card from '../../components/ui/Card.svelte';
	import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
	import { themeStore } from '#lib/stores/themeStore.svelte.js';
	import { APPEARANCE_PREFERENCES, type AppearancePreference } from '#lib/appearance.js';
	import { authStore } from '#lib/authStore.svelte.js';
	import { HANDOFF_AUTO, HANDOFF_TARGET_ORIGIN } from '#lib/handoff/config.js';
	import { guestHandoffStore } from '#lib/handoff/handoffStore.svelte.js';
	import { IS_PLAY_ORIGIN } from '#lib/rules/seo.js';

	let guestId = $state('');
	let restoreInput = $state('');
	let confirmingReset = $state(false);
	let copied = $state(false);
	let cancelButton = $state<HTMLButtonElement | null>(null);

	// Move focus to the safe Cancel action when the reset confirmation appears, so
	// keyboard / screen-reader focus isn't lost when "Start fresh" unmounts.
	$effect(() => {
		if (confirmingReset) cancelButton?.focus();
	});

	onMount(() => {
		guestId = getGuestId();
		void localGamesStore.load();
	});

	$effect(() => {
		if (guestHandoffStore.appliedVersion === 0) return;
		untrack(() => {
			guestId = getGuestId();
			void localGamesStore.load();
			if (authStore.status === 'signed-out') {
				playerOpponentsStore.reset();
				void playerOpponentsStore.load();
			}
		});
	});

	// Which online record this page shows (#226): the signed-in account's union — its own games
	// plus every guest id it has claimed, merged server-side — or this browser's guest record.
	// The session resolves asynchronously (the layout's refresh() may still be in flight when
	// this page mounts), so the fetch is an effect on the SETTLED status rather than an onMount
	// call: 'loading' keeps the skeleton up instead of flashing guest data at a signed-in
	// player, and a runtime sign-out flips the section back to the guest record by itself.
	const onlineStore = $derived(
		authStore.status === 'signed-in' ? myOpponentsStore : playerOpponentsStore,
	);

	$effect(() => {
		const status = authStore.status;
		if (status !== 'loading') untrack(() => void onlineStore.load());
	});

	// The claim set is only needed on this page, so it is fetched here rather than at boot. Guarded on
	// `signed-in` because the session resolves asynchronously — the layout's `refresh()` may still be
	// in flight when this page mounts, and asking as a guest would just 401.
	$effect(() => {
		if (authStore.status === 'signed-in' && !authStore.guestsLoaded) void authStore.loadGuests();
	});

	const record = $derived(buildPlayerRecord(localGamesStore.games));
	const overallTotal = $derived(totalGames(record.overall));

	const lobbyOverall = $derived(aggregateOpponents(onlineStore.opponents));
	const lobbyTotal = $derived(totalGames(lobbyOverall));

	async function copyCode() {
		try {
			await navigator.clipboard.writeText(guestId);
			copied = true;
			setTimeout(() => (copied = false), 1500);
		} catch {
			toastStore.error(m.profile_toast_copy_failed());
		}
	}

	function restore() {
		if (setGuestId(restoreInput)) {
			guestId = getGuestId();
			authStore.notifyGuestIdentityChanged?.();
			restoreInput = '';
			toastStore.success(m.profile_toast_code_restored());
			playerOpponentsStore.reset();
			void playerOpponentsStore.load();
		} else {
			toastStore.error(m.profile_toast_invalid_code());
		}
	}

	function reset() {
		guestId = resetGuestId();
		authStore.notifyGuestIdentityChanged?.();
		confirmingReset = false;
		toastStore.info(m.profile_toast_new_identity());
		playerOpponentsStore.reset();
		void playerOpponentsStore.load();
	}

	// How many opponents each record names before sending the visitor to My games for the rest.
	const TOP_OPPONENTS = 3;
	const topOnline = $derived(
		[...onlineStore.opponents].sort((a, b) => b.games - a.games).slice(0, TOP_OPPONENTS),
	);
	const topDevice = $derived(
		[...record.perBot].sort((a, b) => totalGames(b) - totalGames(a)).slice(0, TOP_OPPONENTS),
	);

	const signedIn = $derived(authStore.status === 'signed-in');

	// Keyed by the preference type: a choice added to the model without a label is a type error.
	const APPEARANCE_LABELS: Record<AppearancePreference, () => string> = {
		system: m.nav_theme_system,
		light: m.nav_theme_light,
		dark: m.nav_theme_dark,
	};
	const appearances = $derived(
		APPEARANCE_PREFERENCES.map((value) => ({ value, label: APPEARANCE_LABELS[value]() })),
	);

	const LABEL = 'm-0 text-xs font-bold tracking-widest text-content-muted uppercase';
	const H2 = 'm-0 mt-1 text-lg font-bold text-content';
	const FIELD =
		'min-h-11 min-w-40 flex-1 rounded-control border border-border-strong px-3 font-mono text-sm text-content focus-visible:focus-ring';
</script>

{#snippet opponentRow(
	href: string,
	name: string,
	counts: { wins: number; draws: number; losses: number },
	games: number,
)}
	<li class="border-t border-border">
		<!-- eslint-disable svelte/no-navigation-without-resolve -- the caller passes a resolved path -->
		<a
			{href}
			class="flex min-h-12 flex-wrap items-center justify-between gap-x-3 py-1.5 text-content no-underline hover:bg-surface-hover focus-visible:focus-ring"
		>
			<span class="min-w-0 truncate font-semibold">{name}</span>
			<span class="text-sm text-content-muted tabular-nums">
				{m.profile_account_games({ count: games })} ·
				{m.profile_account_opponent_record(counts)}
			</span>
		</a>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	</li>
{/snippet}

<section class="flex flex-col gap-6">
	<header class="flex flex-col gap-1.5">
		<p class={LABEL}>{m.profile_account_eyebrow()}</p>
		<!-- A heading with a name is set in the sans face: the serif one has old-style digits. -->
		<h1 class="m-0 text-3xl leading-tight font-bold tracking-tight text-content md:text-4xl">
			{signedIn && authStore.nickname ? authStore.nickname : m.profile_account_title_guest()}
		</h1>
		<p class="m-0 max-w-2xl text-content-muted md:text-lg">
			{signedIn ? m.profile_account_lead_member() : m.profile_account_lead_guest()}
		</p>
	</header>

	<div class="grid items-start gap-6 lg:grid-cols-2">
		<div class="flex min-w-0 flex-col gap-6">
			<AccountPanel />

			{#if authStore.status === 'signed-out' && authStore.canSignIn}
				<!-- An offer, not a gate: everything on this page works the same without an account.
				     It names what signing in adds, so it reads as an option. -->
				<Card as="section" padding="lg" aria-labelledby="account-guest" class="flex flex-col gap-3">
					<div>
						<p class={LABEL}>{m.profile_account_identity()}</p>
						<h2 id="account-guest" class={H2}>{m.profile_account_guest_title()}</h2>
					</div>
					<p class="m-0 text-content-muted">{m.profile_account_guest_text()}</p>
					<Button variant="primary" size="lg" class="self-start" onclick={() => authStore.signIn()}>
						{m.profile_account_sign_in()}
					</Button>
				</Card>
			{/if}

			<Card as="section" padding="lg" aria-labelledby="account-code" class="flex flex-col gap-3">
				<div>
					<p class={LABEL}>{m.profile_account_code()}</p>
					<h2 id="account-code" class={H2}>{m.profile_account_code_title()}</h2>
				</div>
				<p class="m-0 text-content-muted">
					{signedIn ? m.profile_account_code_text_member() : m.profile_account_code_text()}
				</p>
				<div class="flex flex-wrap items-center gap-2.5">
					<code class="{FIELD} flex items-center truncate bg-surface-hover" title={guestId}>
						{guestId}
					</code>
					<Button onclick={copyCode}>
						<span aria-live="polite">
							{copied ? m.profile_account_code_copied() : m.profile_account_code_copy()}
						</span>
					</Button>
				</div>

				<form
					onsubmit={(e) => {
						e.preventDefault();
						restore();
					}}
					class="flex flex-col gap-2 border-t border-border pt-4"
				>
					<label for="restore-code" class="text-sm font-bold text-content">
						{m.profile_account_code_restore_label()}
					</label>
					<div class="flex flex-wrap items-center gap-2.5">
						<input
							id="restore-code"
							bind:value={restoreInput}
							placeholder={m.profile_account_code_placeholder()}
							spellcheck="false"
							autocomplete="off"
							class="{FIELD} bg-surface"
						/>
						<Button type="submit" disabled={!restoreInput.trim()}>
							{m.profile_account_code_restore()}
						</Button>
					</div>
				</form>
			</Card>

			{#key guestId}
				<GuestLinkPanel />
			{/key}

			{#if !IS_PLAY_ORIGIN && HANDOFF_TARGET_ORIGIN && !HANDOFF_AUTO}
				<Card as="section" padding="lg" aria-labelledby="account-move" class="flex flex-col gap-3">
					<div>
						<p class={LABEL}>{m.handoff_me_eyebrow()}</p>
						<h2 id="account-move" class={H2}>{m.handoff_me_title()}</h2>
					</div>
					<p class="m-0 text-content-muted">{m.handoff_me_body()}</p>
					<Button
						variant="primary"
						class="self-start"
						disabled={guestHandoffStore.transferring}
						onclick={() => void guestHandoffStore.startHandoff({ pathOverride: '/me' })}
					>
						{m.handoff_me_action()}
					</Button>
				</Card>
			{/if}

			<Card as="section" padding="lg" aria-labelledby="account-look" class="flex flex-col gap-3">
				<h2 id="account-look" class={LABEL}>{m.nav_appearance()}</h2>
				<SegmentedControl
					label={m.nav_appearance()}
					options={appearances}
					value={themeStore.preference}
					onchange={(value) => themeStore.setPreference(value)}
					class="self-start max-sm:w-full"
				/>
				<p class="m-0 text-sm text-content-muted">{m.nav_appearance_hint()}</p>
			</Card>
		</div>

		<div class="flex min-w-0 flex-col gap-6">
			<Card as="section" padding="lg" aria-labelledby="account-online" class="flex flex-col gap-3">
				<div>
					<p class={LABEL}>{m.profile_account_online()}</p>
					<h2 id="account-online" class={H2}>{m.profile_account_online_title()}</h2>
				</div>

				{#if !isLiveEnabled()}
					<p class="m-0 text-content-muted">{m.profile_account_online_off()}</p>
				{:else if onlineStore.error}
					<!-- A failed request must never also claim "you have not played anyone online", which
					     could be flatly false for this visitor. -->
					<p
						role="alert"
						class="m-0 rounded-xl border border-danger/30 bg-danger/10 p-3 text-danger"
					>
						{m.profile_account_online_error()}
					</p>
					<Button class="self-start" onclick={() => void onlineStore.load()}>
						{m.profile_account_online_retry()}
					</Button>
				{:else if !onlineStore.loaded}
					<div class="h-24 animate-pulse rounded-xl bg-surface-hover"></div>
				{:else if lobbyTotal === 0}
					<p class="m-0 text-content-muted">{m.profile_account_online_empty()}</p>
					<!-- eslint-disable svelte/no-navigation-without-resolve -- resolved, with the tab of open tables -->
					<Button variant="primary" class="self-start" href="{resolve('/play')}?tab=table">
						{m.profile_account_online_find()}
					</Button>
					<!-- eslint-enable svelte/no-navigation-without-resolve -->
				{:else}
					<RecordTiles counts={lobbyOverall} />
					<h3 class="m-0 mt-2 text-sm font-bold text-content">{m.profile_account_opponents()}</h3>
					<ul class="m-0 list-none p-0">
						<!-- Linking a union row is valid since #229: /games reads the same identity as
						     this card, so the filtered list matches what the row claims. -->
						{#each topOnline as opp (opponentVsQuery(opp))}
							{@render opponentRow(
								resolve(`games?vs=${encodeURIComponent(opponentVsQuery(opp))}`),
								opponentLabel(opp),
								opp,
								opp.games,
							)}
						{/each}
					</ul>
					<!-- eslint-disable svelte/no-navigation-without-resolve -- resolved, with the source filter -->
					<Button class="self-start" href="{resolve('/games')}?source=lobby">
						{m.profile_account_all_games()}
					</Button>
					<!-- eslint-enable svelte/no-navigation-without-resolve -->
				{/if}
			</Card>

			<Card as="section" padding="lg" aria-labelledby="account-device" class="flex flex-col gap-3">
				<div>
					<p class={LABEL}>{m.profile_account_device()}</p>
					<h2 id="account-device" class={H2}>{m.profile_account_device_title()}</h2>
				</div>
				<p class="m-0 text-content-muted">{m.profile_account_device_text()}</p>

				{#if !localGamesStore.loaded && !localGamesStore.error}
					<div class="h-24 animate-pulse rounded-xl bg-surface-hover"></div>
				{:else if localGamesStore.error && overallTotal === 0}
					<p
						role="alert"
						class="m-0 rounded-xl border border-danger/30 bg-danger/10 p-3 text-danger"
					>
						{m.profile_account_device_error({ error: localGamesStore.error })}
					</p>
				{:else if overallTotal === 0}
					<p class="m-0 text-content">{m.profile_account_device_empty()}</p>
					<Button variant="primary" class="self-start" href={resolve('/play')}>
						{m.profile_account_device_play()}
					</Button>
				{:else}
					<RecordTiles counts={record.overall} />
					<ul class="m-0 mt-2 list-none p-0">
						{#each topDevice as bot (bot.algorithm)}
							{@render opponentRow(
								resolve(
									`games?vs=${encodeURIComponent(vsParamValue({ kind: 'local', algorithm: bot.algorithm }))}`,
								),
								bot.label,
								bot,
								totalGames(bot),
							)}
						{/each}
					</ul>
					<!-- eslint-disable svelte/no-navigation-without-resolve -- resolved, with the source filter -->
					<Button class="self-start" href="{resolve('/games')}?source=device">
						{m.profile_account_device_games()}
					</Button>
					<!-- eslint-enable svelte/no-navigation-without-resolve -->
				{/if}
			</Card>

			{#if !signedIn}
				<Card as="section" padding="lg" aria-labelledby="account-reset" class="flex flex-col gap-3">
					<div>
						<p class={LABEL}>{m.profile_account_start_over()}</p>
						<h2 id="account-reset" class={H2}>{m.profile_account_reset_title()}</h2>
					</div>
					<p class="m-0 text-content-muted">{m.profile_account_reset_text()}</p>
					{#if confirmingReset}
						<p class="m-0 text-sm text-danger">{m.profile_account_reset_warning()}</p>
						<div class="flex flex-wrap gap-2.5">
							<Button variant="danger" filled onclick={reset}>
								{m.profile_account_reset_confirm()}
							</Button>
							<button
								type="button"
								bind:this={cancelButton}
								onclick={() => (confirmingReset = false)}
								class="min-h-11 cursor-pointer rounded-control border border-border-strong bg-transparent px-4 text-sm font-bold text-content hover:bg-surface-hover focus-visible:focus-ring"
							>
								{m.profile_account_cancel()}
							</button>
						</div>
					{:else}
						<Button variant="danger" class="self-start" onclick={() => (confirmingReset = true)}>
							{m.profile_account_reset_action()}
						</Button>
					{/if}
				</Card>
			{/if}

			<DeleteAccountPanel />
		</div>
	</div>
</section>

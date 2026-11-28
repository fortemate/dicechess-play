<script lang="ts">
	// Linking anonymous history to an account (#236, ADR-0017).
	//
	// Nothing is rewritten by this: `game_results` keeps the `guest:` ids the games were played under,
	// and the owner's history becomes a union at read time. That is what makes it safe — immutable
	// records stay immutable, and the only new fact is a link row.
	//
	// The claim is TERMINAL and first-writer-wins: a guest identity belongs to at most one account,
	// forever. So `claimed-by-another` must not offer a retry, and the confirm step exists because this
	// is not undoable from the UI.
	//
	// Privacy note that shapes the copy: linking does NOT make the guest id public. The public profile
	// counts `user:` games only — otherwise signing up would retroactively deanonymise every anonymous
	// game that browser ever played.
	import { authStore } from '#lib/authStore.svelte.js';
	import { toastStore } from '#lib/toastStore.svelte.js';
	import { m } from '#lib/paraglide/messages.js';
	import Button from './ui/Button.svelte';
	import Card from './ui/Card.svelte';
	import { getGuestUuid } from '#lib/ingest/guestIdentity.js';
	import { myOpponentsStore } from '#lib/stores/playerOpponentsStore.svelte.js';

	// Read once: this is the identity of the browser the page is open in, and it does not change while
	// the page is mounted (resetting it happens further down the page and reloads the section).
	const currentGuest = getGuestUuid();

	let linking = $state(false);
	let confirming = $state(false);
	let terminalError = $state<string | null>(null);
	let cancelButton = $state<HTMLButtonElement | null>(null);

	// Move focus to the safe action when the confirmation appears, matching the reset flow on this page.
	$effect(() => {
		if (confirming) cancelButton?.focus();
	});

	async function link() {
		linking = true;
		const result = await authStore.claimCurrentGuest();
		linking = false;
		confirming = false;
		switch (result.outcome) {
			case 'linked':
				toastStore.success(m.profile_toast_browser_games_linked());
				// The account union just grew (#226) — this panel lives on /me, where the Online
				// section renders that union, so refetch or the toast's claim stays invisible.
				myOpponentsStore.reset();
				void myOpponentsStore.load();
				break;
			case 'claimed-by-another':
				// Final. One guest identity, one account, forever — a retry cannot succeed.
				terminalError = m.profile_account_link_claimed();
				break;
			case 'invalid':
				terminalError = result.reason;
				break;
			case 'signed-out':
				toastStore.error(m.profile_toast_signed_out());
				break;
			case 'unavailable':
				toastStore.error(m.profile_toast_server_unreachable());
				break;
		}
	}
</script>

{#if authStore.status === 'signed-in'}
	<Card as="section" padding="lg" aria-labelledby="account-link" class="flex flex-col gap-3">
		<div>
			<p class="m-0 text-xs font-bold tracking-widest text-content-muted uppercase">
				{m.profile_account_link()}
			</p>
			<h2 id="account-link" class="m-0 text-lg font-bold text-content mt-1">
				{m.profile_account_link_title()}
			</h2>
		</div>
		<p class="m-0 text-content-muted">{m.profile_account_link_text()}</p>

		{#if !authStore.guestsLoaded}
			<div class="h-11 animate-pulse rounded-control bg-surface-hover"></div>
		{:else if authStore.guests.length === 0}
			<p class="m-0 text-content-muted">{m.profile_account_link_none()}</p>
		{:else}
			<ul class="m-0 flex list-none flex-col gap-2 p-0">
				{#each authStore.guests as guest (guest)}
					<li class="flex items-center gap-2">
						<code
							class="min-w-0 flex-1 truncate rounded-control border border-border bg-surface-hover px-3 py-2.5 font-mono text-sm text-content"
							title={guest}
						>
							guest:{guest}
						</code>
						{#if guest === currentGuest}
							<span class="shrink-0 text-sm font-bold text-content-muted">
								{m.profile_account_link_this_browser()}
							</span>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}

		{#if terminalError}
			<p class="m-0 text-sm text-danger" role="alert">{terminalError}</p>
		{:else if authStore.guestsLoaded && !authStore.currentGuestLinked}
			{#if confirming}
				<div class="flex flex-col gap-3 border-t border-border pt-4">
					<p class="m-0 text-sm text-danger">{m.profile_account_link_warning()}</p>
					<div class="flex flex-wrap gap-2.5">
						<Button variant="primary" onclick={() => void link()} disabled={linking}>
							{linking ? m.profile_account_link_busy() : m.profile_account_link_confirm()}
						</Button>
						<button
							type="button"
							bind:this={cancelButton}
							onclick={() => (confirming = false)}
							class="min-h-11 cursor-pointer rounded-control border border-border-strong bg-transparent px-4 text-sm font-bold text-content hover:bg-surface-hover focus-visible:focus-ring"
						>
							{m.profile_account_cancel()}
						</button>
					</div>
				</div>
			{:else}
				<Button class="self-start" onclick={() => (confirming = true)}>
					{m.profile_account_link_action()}
				</Button>
			{/if}
		{/if}
	</Card>
{/if}

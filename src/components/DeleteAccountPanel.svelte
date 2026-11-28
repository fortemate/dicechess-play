<script lang="ts">
	// Self-service account deletion (#237, ADR-0017) — the only irreversible action on this page.
	//
	// play-api requires the body to echo the account's own nickname. That is NOT CSRF protection
	// (`SameSite=Lax` plus a non-simple method already covers that) but a guard against a mis-wired
	// client deleting the wrong account, which is why this form makes the person type it rather than
	// sending it for them.
	//
	// What deletion does and does not do, because the copy has to be honest about it: identities and
	// guest links cascade away, so the `user:<uuid>` left in past games stops resolving to anyone —
	// history is anonymised, not rewritten. The nickname becomes reusable, and signing in again with
	// the same Google account mints a FRESH account with no history.
	import { authStore } from '#lib/authStore.svelte.js';
	import { toastStore } from '#lib/toastStore.svelte.js';
	import { m } from '#lib/paraglide/messages.js';
	import Button from './ui/Button.svelte';
	import Card from './ui/Card.svelte';

	let open = $state(false);
	let confirmInput = $state('');
	let deleting = $state(false);
	let error = $state<string | null>(null);
	let cancelButton = $state<HTMLButtonElement | null>(null);

	// Focus the safe action when the panel opens — the destructive button must not be what a keyboard
	// lands on first.
	$effect(() => {
		if (open) cancelButton?.focus();
	});

	// Case-INSENSITIVE on purpose, and it must stay that way: play-api compares with
	// `equalsIgnoreCase` (`AuthRoutes.scala`, pinned by a test that creates "DelNick" and deletes with
	// "delnick"). Display casing belongs to the player, so an exact echo would fail a deliberate action
	// for a reason nobody can see. Tightening this to `===` would make the button refuse input the
	// server accepts — stricter is not safer here, it is just a dead end.
	const matches = $derived(confirmInput.trim().toLowerCase() === authStore.nickname?.toLowerCase());

	function close() {
		open = false;
		confirmInput = '';
		error = null;
	}

	async function remove() {
		deleting = true;
		error = null;
		const result = await authStore.remove(confirmInput.trim());
		deleting = false;
		switch (result.outcome) {
			case 'deleted':
				close();
				toastStore.info(m.profile_toast_account_deleted());
				break;
			case 'invalid':
				error = result.reason;
				break;
			case 'signed-out':
				close();
				toastStore.error(m.profile_toast_signed_out());
				break;
			case 'unavailable':
				error = m.profile_toast_server_unreachable();
				break;
		}
	}
</script>

{#if authStore.status === 'signed-in'}
	<Card as="section" padding="lg" aria-labelledby="account-delete" class="flex flex-col gap-3">
		<div>
			<p class="m-0 text-xs font-bold tracking-widest text-content-muted uppercase">
				{m.profile_account_start_over()}
			</p>
			<h2 id="account-delete" class="m-0 text-lg font-bold text-content mt-1">
				{m.profile_account_delete_title()}
			</h2>
		</div>
		<p class="m-0 text-content-muted">{m.profile_account_delete_text()}</p>

		{#if open}
			<label for="delete-confirm" class="text-sm font-bold text-content">
				{m.profile_account_delete_type({ nickname: authStore.nickname ?? '' })}
			</label>
			<form
				onsubmit={(e) => {
					e.preventDefault();
					void remove();
				}}
				class="flex flex-wrap items-center gap-2.5"
			>
				<input
					id="delete-confirm"
					bind:value={confirmInput}
					spellcheck="false"
					autocomplete="off"
					class="min-h-11 min-w-40 flex-1 rounded-control border border-border-strong bg-surface px-3 font-mono text-content focus-visible:focus-ring"
				/>
				<Button type="submit" variant="danger" filled disabled={!matches || deleting}>
					{deleting ? m.profile_account_delete_busy() : m.profile_account_delete_action()}
				</Button>
				<button
					type="button"
					bind:this={cancelButton}
					onclick={close}
					class="min-h-11 cursor-pointer rounded-control border border-border-strong bg-transparent px-4 text-sm font-bold text-content hover:bg-surface-hover focus-visible:focus-ring"
				>
					{m.profile_account_cancel()}
				</button>
			</form>
			{#if error}
				<p class="m-0 text-sm text-danger" role="alert">{error}</p>
			{/if}
		{:else}
			<Button variant="danger" class="self-start" onclick={() => (open = true)}>
				{m.profile_account_delete_action()}
			</Button>
		{/if}
	</Card>
{/if}

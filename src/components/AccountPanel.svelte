<script lang="ts">
	// The identity card of a signed-in player on /me (ADR-0017, redrawn in #301): the nickname
	// with its rename form, the competitive ratings, the public profile, the player's bots and
	// signing out.
	//
	// Nickname validation is deliberately NOT duplicated here. play-api's `Nicknames.validate` owns the
	// rules — length, allowed characters, and a reserved-word list — and it answers 400 with a
	// human-readable reason that this form shows verbatim. Re-implementing the list client-side would
	// drift the moment either side changes, and the server has to check anyway. What IS mirrored is the
	// cheap stuff the browser can enforce for free (`minlength`/`maxlength`), because a form that only
	// fails after a round-trip feels broken.
	import { resolve } from '$app/paths';
	import { authStore } from '#lib/authStore.svelte.js';
	import CategoryRatings from './CategoryRatings.svelte';
	import { toastStore } from '#lib/toastStore.svelte.js';
	import { m } from '#lib/paraglide/messages.js';
	import Button from './ui/Button.svelte';
	import Card from './ui/Card.svelte';

	let editing = $state(false);
	let draft = $state('');
	let error = $state<string | null>(null);
	let saving = $state(false);
	let input = $state<HTMLInputElement | null>(null);

	// Focus the field when the editor opens, so the rename is usable from the keyboard alone.
	$effect(() => {
		if (editing) input?.focus();
	});

	function startEditing() {
		draft = authStore.nickname ?? '';
		error = null;
		editing = true;
	}

	function cancel() {
		editing = false;
		error = null;
	}

	async function save() {
		const next = draft.trim();
		if (next === '' || next === authStore.nickname) {
			cancel();
			return;
		}
		saving = true;
		error = null;
		const result = await authStore.rename(next);
		saving = false;
		switch (result.outcome) {
			case 'updated':
				editing = false;
				toastStore.success(m.profile_toast_nickname_updated());
				break;
			case 'taken':
				error = m.profile_account_taken();
				break;
			case 'invalid':
				// play-api's own wording — it knows which rule was broken.
				error = result.reason;
				break;
			case 'signed-out':
				toastStore.error(m.profile_toast_signed_out());
				break;
			case 'unavailable':
				error = m.profile_toast_server_unreachable();
				break;
		}
	}
</script>

{#if authStore.account}
	<Card as="section" padding="lg" aria-labelledby="account-identity" class="flex flex-col gap-4">
		<div>
			<p class="m-0 text-xs font-bold tracking-widest text-content-muted uppercase">
				{m.profile_account_identity()}
			</p>
			<h2 id="account-identity" class="m-0 text-lg font-bold text-content mt-1">
				{m.profile_account_member_title()}
			</h2>
		</div>

		<div class="flex flex-wrap items-center gap-3">
			<span
				class="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary font-bold text-primary-content"
				aria-hidden="true"
			>
				{authStore.initial}
			</span>
			{#if editing}
				<form
					onsubmit={(e) => {
						e.preventDefault();
						void save();
					}}
					class="flex min-w-0 flex-1 flex-wrap items-center gap-2"
				>
					<input
						bind:this={input}
						bind:value={draft}
						aria-label={m.profile_account_nickname()}
						minlength="3"
						maxlength="24"
						spellcheck="false"
						autocomplete="off"
						class="min-h-11 min-w-40 flex-1 rounded-control border border-border-strong bg-surface px-3 text-content focus-visible:focus-ring"
					/>
					<Button type="submit" variant="primary" disabled={saving}>
						{saving ? m.profile_account_saving() : m.profile_account_save()}
					</Button>
					<Button onclick={cancel}>{m.profile_account_cancel()}</Button>
				</form>
			{:else}
				<span class="min-w-0 flex-1 truncate text-lg font-bold text-content">
					{authStore.nickname}
				</span>
				<Button onclick={startEditing}>{m.profile_account_rename()}</Button>
			{/if}
		</div>

		{#if error}
			<p class="m-0 text-sm text-danger" role="alert">{error}</p>
		{/if}

		<!-- Sparse per-speed entries are the measured competitive ratings. The legacy scalar can
		     be an unplayed default, so this account view uses the same honest rows as profiles. -->
		<div class="flex flex-col gap-3 border-t border-border pt-4">
			<h3 class="m-0 text-sm font-bold text-content">{m.common_rating_competitive()}</h3>
			<CategoryRatings ratings={authStore.account.ratings ?? []} />
		</div>

		<div class="flex flex-wrap gap-2.5 border-t border-border pt-4">
			<Button href={resolve('/players/[nickname]', { nickname: authStore.nickname ?? '' })}>
				{m.profile_account_public_profile()}
			</Button>
			<Button href={resolve('/me/bots')}>{m.profile_account_my_bots()}</Button>
			{#if authStore.account.admin === true}
				<!-- Visibility is a courtesy only. `/me/admin/bots` still asks play-api on every write. -->
				<Button href={resolve('/me/admin/bots')}>{m.profile_account_admin_bots()}</Button>
			{/if}
			<Button onclick={() => void authStore.signOut()}>{m.profile_account_sign_out()}</Button>
		</div>
	</Card>
{/if}

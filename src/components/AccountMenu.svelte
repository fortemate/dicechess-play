<script lang="ts">
	// The account menu of the shell (#264): the one entrance to what belongs to the visitor.
	// It replaces two header controls, a "Profile" destination and a theme picker, so the header
	// keeps to the four destinations of the site.
	//
	// It holds My games, Profile and My bots, the Appearance control (system, light, dark) and
	// signing in or out. The site is anonymous-first: a guest is told what signing in adds, once,
	// here, and is never asked anywhere else in the shell. Nothing is promised that cannot work:
	// the sign-in button is shown only when the server said nobody is signed in and signing in is
	// possible.
	//
	// A button that opens a dialog: a panel under the button on a wide screen, a sheet from the
	// bottom on a phone. Opening moves focus into it; Escape, a press outside, and following one
	// of its links close it, and closing by the keyboard gives focus back to the button.
	import { tick } from 'svelte';
	import { resolve } from '$app/paths';
	import { APPEARANCE_PREFERENCES, type AppearancePreference } from '#lib/appearance.js';
	import { authStore } from '#lib/authStore.svelte.js';
	import { m } from '#lib/paraglide/messages.js';
	import { themeStore } from '#lib/stores/themeStore.svelte.js';
	import Button from './ui/Button.svelte';
	import SegmentedControl from './ui/SegmentedControl.svelte';

	// Keyed by the preference type: a choice added to the model without a label is a type error.
	const APPEARANCE_LABELS: Record<AppearancePreference, () => string> = {
		system: m.nav_theme_system,
		light: m.nav_theme_light,
		dark: m.nav_theme_dark,
	};
	const appearances = $derived(
		APPEARANCE_PREFERENCES.map((value) => ({ value, label: APPEARANCE_LABELS[value]() })),
	);

	const links = [
		{ path: '/games', label: m.nav_account_games },
		{ path: '/me', label: m.nav_account_profile },
		{ path: '/me/bots', label: m.nav_account_bots },
	] as const;

	const panelId = $props.id();
	let open = $state(false);
	let root = $state<HTMLElement>();
	let trigger = $state<HTMLButtonElement>();
	let panel = $state<HTMLElement>();

	const signedIn = $derived(authStore.status === 'signed-in');
	const name = $derived(signedIn ? authStore.nickname : null);

	async function openMenu() {
		open = true;
		await tick();
		// The first thing to do in the menu, not its close button.
		panel
			?.querySelector<HTMLElement>('a[href], button:not([disabled]):not([data-account-close])')
			?.focus();
	}
	function closeMenu(returnFocus = false) {
		if (!open) return;
		open = false;
		if (returnFocus) trigger?.focus();
	}

	$effect(() => {
		if (!open) return;
		const onPointerDown = (event: PointerEvent) => {
			if (root && !root.contains(event.target as Node)) closeMenu();
		};
		const onKeydown = (event: KeyboardEvent) => {
			if (event.key === 'Escape') {
				event.preventDefault();
				closeMenu(true);
			}
		};
		document.addEventListener('pointerdown', onPointerDown);
		document.addEventListener('keydown', onKeydown);
		return () => {
			document.removeEventListener('pointerdown', onPointerDown);
			document.removeEventListener('keydown', onKeydown);
		};
	});

	async function signOut() {
		closeMenu();
		await authStore.signOut();
	}

	const rowClass =
		'flex min-h-11 items-center rounded-control px-2 text-base font-semibold text-content no-underline hover:bg-surface-hover focus-visible:focus-ring';
	const label = 'm-0 text-xs font-bold tracking-wider text-content-muted uppercase';
</script>

<div class="relative" bind:this={root}>
	<button
		bind:this={trigger}
		type="button"
		aria-haspopup="dialog"
		aria-expanded={open}
		aria-controls={panelId}
		aria-label={name ? m.nav_account_of({ name }) : m.nav_account()}
		onclick={() => (open ? closeMenu() : openMenu())}
		class="flex size-11 cursor-pointer items-center justify-center rounded-full border border-border-strong bg-transparent text-content transition-colors hover:bg-surface-hover focus-visible:focus-ring"
	>
		{#if signedIn}
			<span aria-hidden="true" class="text-base font-bold">{authStore.initial}</span>
		{:else}
			<svg
				viewBox="0 0 24 24"
				class="size-5"
				fill="none"
				stroke="currentColor"
				stroke-width="1.7"
				stroke-linecap="round"
				aria-hidden="true"
			>
				<circle cx="12" cy="8" r="3.4" />
				<path d="M5 19.5c0-3.4 3-6 7-6s7 2.6 7 6" />
			</svg>
		{/if}
	</button>

	{#if open}
		<!-- On a phone the sheet covers the lower part of the screen; the rest is dimmed and a
		     press on it closes the sheet. The veil is inside this component, so the document
		     handler above does not count a press on it as a press outside: it closes the sheet
		     itself. -->
		<div
			aria-hidden="true"
			data-account-veil
			class="fixed inset-0 z-40 bg-scrim/50 sm:hidden"
			onpointerdown={() => closeMenu()}
		></div>
		<div
			id={panelId}
			bind:this={panel}
			role="dialog"
			aria-label={m.nav_account()}
			class="z-50 flex flex-col gap-3 border border-border bg-surface p-4 text-content shadow-xl max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:max-h-[85dvh] max-sm:overflow-y-auto max-sm:rounded-t-card max-sm:pb-[calc(1rem+env(safe-area-inset-bottom))] sm:absolute sm:right-0 sm:mt-2 sm:w-80 sm:rounded-card"
		>
			<!-- On a phone the button that opened the sheet is under the veil: the sheet brings
			     its own way out. -->
			<button
				type="button"
				onclick={() => closeMenu(true)}
				class="absolute top-2 right-2 flex size-11 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-content-muted hover:bg-surface-hover hover:text-content focus-visible:focus-ring sm:hidden"
				aria-label={m.nav_account_close()}
				data-account-close
			>
				<svg
					viewBox="0 0 24 24"
					class="size-5"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					aria-hidden="true"
				>
					<path d="M6 6l12 12M18 6 6 18" />
				</svg>
			</button>
			<div class="flex flex-col gap-2 max-sm:pr-10">
				{#if signedIn}
					<p class="m-0 text-sm text-content-muted">{m.nav_account_signed_in()}</p>
					<p class="m-0 text-lg font-bold break-words">{authStore.nickname}</p>
				{:else}
					<p class="m-0 text-lg font-bold">{m.nav_account_guest()}</p>
					{#if authStore.status === 'loading'}
						<p class="m-0 text-sm text-content-muted">{m.nav_account_checking()}</p>
					{:else if authStore.status === 'signed-out' && authStore.canSignIn}
						<p class="m-0 text-sm text-content-muted">{m.nav_account_guest_text()}</p>
						<Button variant="primary" block onclick={() => authStore.signIn()}>
							{m.nav_account_sign_in_google()}
						</Button>
					{:else}
						<p class="m-0 text-sm text-content-muted">{m.nav_account_unavailable()}</p>
					{/if}
				{/if}
			</div>

			<ul class="m-0 flex list-none flex-col border-t border-border p-0 pt-2">
				{#each links as link (link.path)}
					<li>
						<a href={resolve(link.path)} class={rowClass} onclick={() => closeMenu()}>
							{link.label()}
						</a>
					</li>
				{/each}
			</ul>

			<div class="flex flex-col gap-2 border-t border-border pt-3">
				<p class={label} id="{panelId}-appearance">{m.nav_appearance()}</p>
				<SegmentedControl
					label={m.nav_appearance()}
					options={appearances}
					value={themeStore.preference}
					onchange={(value) => themeStore.setPreference(value)}
					class="w-full"
				/>
				<p class="m-0 text-sm text-content-muted">{m.nav_appearance_hint()}</p>
			</div>

			{#if signedIn}
				<div class="border-t border-border pt-2">
					<button
						type="button"
						class="{rowClass} w-full cursor-pointer border-0 bg-transparent"
						onclick={signOut}
					>
						{m.nav_account_sign_out()}
					</button>
				</div>
			{/if}
		</div>
	{/if}
</div>

<script lang="ts">
	// The shell of the application (#264): what is around every page except the product page of
	// the Fire TV app at `/`.
	//
	//   - A header with the brand link, the four destinations, "Sign in" and the account
	//     button. On a phone the destinations move to a bar at the bottom of the screen.
	//   - The brand link goes to Arena, the first destination. It no longer leaves the
	//     application for the product page.
	//   - One content width for every page.
	//   - A skip link as the first thing a keyboard reaches, and `aria-current` on the
	//     destination a page belongs to (`lib/shell/destinations` decides which).
	//
	// During a game the header, the footer and the bottom bar are not shown: the pages of a game
	// set `chromeStore.zen` and bring a slim bar of their own.
	//
	// It also asks play-api who the visitor is, once per page load. There is no local shortcut:
	// the session is an HttpOnly cookie on play-api's host, so the SPA cannot inspect it and a
	// stale local flag would survive an expired or revoked session. `fetchMe` short-circuits
	// without a request when no play-api base URL is configured.
	import type { Snippet } from 'svelte';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { authStore } from '#lib/authStore.svelte.js';
	import { m } from '#lib/paraglide/messages.js';
	import { CANONICAL_ORIGIN, IS_PLAY_ORIGIN } from '#lib/rules/seo.js';
	import { DESTINATIONS, destinationOf, type Destination } from '#lib/shell/destinations.js';
	import { chromeStore } from '#lib/stores/chromeStore.svelte.js';
	import AccountMenu from './AccountMenu.svelte';
	import FirstLoginOnboarding from './FirstLoginOnboarding.svelte';
	import GuestHandoffNotice from './GuestHandoffNotice.svelte';
	import ToastContainer from './ToastContainer.svelte';
	import BrandMark from './BrandMark.svelte';

	$effect(() => {
		void authStore.refresh();
	});

	let { children }: { children: Snippet } = $props();

	const current = $derived(destinationOf(page.route?.id));
	const rulesHref = IS_PLAY_ORIGIN ? `${CANONICAL_ORIGIN}/rules` : resolve('/rules');
	const licensesHref = IS_PLAY_ORIGIN ? `${CANONICAL_ORIGIN}/licenses` : resolve('/licenses');
	const tvAppHref = IS_PLAY_ORIGIN
		? `${CANONICAL_ORIGIN}/`
		: 'https://www.amazon.com/dp/B0HL6K9N47/';
	const destinationHref = (destination: (typeof DESTINATIONS)[number]) =>
		destination.id === 'rules' ? rulesHref : resolve(destination.path);

	const WIDTH = 'mx-auto w-full max-w-6xl px-3 sm:px-6';
	const footLink = 'text-content-muted underline-offset-4 hover:text-content hover:underline';
</script>

{#snippet icon(id: Destination)}
	<svg
		viewBox="0 0 24 24"
		class="size-6"
		fill="none"
		stroke="currentColor"
		stroke-width="1.7"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		{#if id === 'arena'}
			<path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.500 6.5S2.5 12 2.5 12Z" />
			<circle cx="12" cy="12" r="2.8" />
		{:else if id === 'play'}
			<rect x="4.5" y="4.5" width="15" height="15" rx="3" />
			<circle cx="9" cy="9" r="0.6" fill="currentColor" />
			<circle cx="15" cy="15" r="0.6" fill="currentColor" />
			<circle cx="15" cy="9" r="0.6" fill="currentColor" />
			<circle cx="9" cy="15" r="0.6" fill="currentColor" />
			<circle cx="12" cy="12" r="0.6" fill="currentColor" />
		{:else if id === 'leaderboard'}
			<path d="M5 20v-7h4v7M10 20V5h4v15M15 20v-10h4v10M3.5 20h17" />
		{:else}
			<path
				d="M12 6.5c-2-1.3-4.500-1.5-7-1v12.5c2.5-.5 5-.3 7 1 2-1.3 4.500-1.5 7-1V5.500c-2.5-.5-5-.3-7 1Z"
			/>
			<path d="M12 6.5V19" />
		{/if}
	</svg>
{/snippet}

<div class="flex min-h-screen flex-col bg-background text-content">
	<a
		href="#main"
		class="sr-only focus-visible:not-sr-only focus-visible:fixed focus-visible:top-2 focus-visible:left-2 focus-visible:z-50 focus-visible:rounded-control focus-visible:bg-surface focus-visible:px-4 focus-visible:py-3 focus-visible:font-bold focus-visible:text-content focus-visible:focus-ring"
	>
		{m.nav_skip()}
	</a>

	{#if !chromeStore.zen}
		<!-- Above the bottom bar of a phone: the sheet of the account menu opens from this header
		     and has to cover that bar. -->
		<header class="sticky top-0 z-50 w-full border-b border-border bg-surface">
			<div class="{WIDTH} flex min-h-14 items-center justify-between gap-3 md:min-h-16">
				<div class="flex min-w-0 items-center gap-2 md:gap-6">
					<a
						href={resolve('/arena')}
						aria-label={m.nav_brand_to_arena()}
						class="flex min-h-11 items-center gap-2 text-content no-underline focus-visible:focus-ring"
					>
						<BrandMark class="size-5 text-content" />
						<span class="text-base font-bold tracking-tight whitespace-nowrap">
							{m.nav_brand()}
						</span>
					</a>

					<nav aria-label={m.nav_primary()} class="flex items-center gap-1 max-sm:hidden">
						{#each DESTINATIONS as destination (destination.id)}
							<!-- eslint-disable svelte/no-navigation-without-resolve -- destinationHref resolves internal routes and canonicalizes /rules on play.* -->
							<a
								href={destinationHref(destination)}
								aria-current={current === destination.id ? 'page' : undefined}
								class="flex min-h-11 items-center rounded-control px-3.5 text-base font-semibold no-underline transition-colors focus-visible:focus-ring
									{current === destination.id
									? 'bg-surface-hover text-content'
									: 'text-content-muted hover:text-content'}"
							>
								{destination.label()}
							</a>
							<!-- eslint-enable svelte/no-navigation-without-resolve -->
						{/each}
					</nav>
				</div>

				<div class="flex items-center gap-2">
					{#if authStore.status === 'signed-out' && authStore.canSignIn}
						<button
							type="button"
							onclick={() => authStore.signIn()}
							class="min-h-11 cursor-pointer rounded-control border-0 bg-transparent px-3 text-base font-bold text-content hover:bg-surface-hover focus-visible:focus-ring max-sm:hidden"
						>
							{m.nav_sign_in()}
						</button>
					{/if}
					<AccountMenu />
				</div>
			</div>
		</header>
	{/if}

	<main
		id="main"
		tabindex="-1"
		class="w-full flex-grow outline-none {chromeStore.zen
			? 'mx-auto max-w-[1800px] px-3 py-3 sm:px-6 sm:py-4'
			: `${WIDTH} py-6 max-sm:pb-24 sm:py-8`}"
	>
		<GuestHandoffNotice />
		{@render children()}
	</main>

	{#if !chromeStore.zen}
		<footer
			aria-label={m.nav_footer_label()}
			class="w-full border-t border-border py-5 text-sm text-content-muted max-sm:mb-[calc(3.5625rem+env(safe-area-inset-bottom))]"
		>
			<div class="{WIDTH} flex flex-col gap-3">
				<div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
					<p class="m-0">{m.nav_footer_by()}</p>
					<p class="m-0 flex flex-wrap items-center gap-x-5 gap-y-1">
						<!-- eslint-disable svelte/no-navigation-without-resolve -- points to canonical storefront / Amazon Appstore on play.* -->
						{#if IS_PLAY_ORIGIN}
							<a class={footLink} href={tvAppHref}>
								{m.nav_footer_tv()}
							</a>
						{:else}
							<a class={footLink} href={tvAppHref} target="_blank" rel="noopener noreferrer">
								{m.nav_footer_tv()}
							</a>
						{/if}
						<a
							class={footLink}
							href="https://dicechess-tv.fortemate.com"
							target="_blank"
							rel="noopener noreferrer"
						>
							{m.nav_footer_docs()}
						</a>
						<a class={footLink} href={rulesHref}>{m.nav_footer_rules()}</a>
						<a class={footLink} href={licensesHref}>{m.nav_footer_licenses()}</a>
						<!-- eslint-enable svelte/no-navigation-without-resolve -->
						<a
							class={footLink}
							href="https://github.com/fortemate/dicechess-play"
							target="_blank"
							rel="noopener noreferrer"
						>
							{m.nav_footer_source()}
						</a>
					</p>
				</div>
				<p class="m-0 text-xs">
					<a
						class={footLink}
						href="https://github.com/fortemate/dicechess-play/blob/main/LICENSE"
						target="_blank"
						rel="noopener noreferrer"
					>
						{m.nav_footer_license()}
					</a>
					· {m.nav_footer_engine_lead()}
					<a
						class={footLink}
						href="https://github.com/fortemate/dicechess-engine"
						target="_blank"
						rel="noopener noreferrer"
					>
						{m.nav_footer_engine()}
					</a>
				</p>
			</div>
		</footer>

		<nav
			aria-label={m.nav_primary()}
			class="fixed inset-x-0 bottom-0 z-40 flex border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] sm:hidden"
		>
			{#each DESTINATIONS as destination (destination.id)}
				<!-- eslint-disable svelte/no-navigation-without-resolve -- destinationHref resolves internal routes and canonicalizes /rules on play.* -->
				<a
					href={destinationHref(destination)}
					aria-current={current === destination.id ? 'page' : undefined}
					class="flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-semibold no-underline transition-colors focus-visible:focus-ring
						{current === destination.id ? 'text-content' : 'text-content-muted'}"
				>
					{@render icon(destination.id)}
					{destination.label()}
				</a>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
			{/each}
		</nav>
	{/if}

	<ToastContainer />
	<FirstLoginOnboarding />
</div>

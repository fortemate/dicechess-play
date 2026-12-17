<script lang="ts">
	import type { Snippet } from 'svelte';
	import { onMount } from 'svelte';
	import { HANDOFF_TARGET_ORIGIN } from '#lib/handoff/config.js';
	import { peekGuestId } from '#lib/ingest/guestIdentity.js';
	import { m } from '#lib/paraglide/messages.js';
	import { retireServiceWorkers } from '#lib/pwaUpdate.js';
	import { DEFAULT_PLAY_ORIGIN } from '#lib/rules/seo.js';
	import BrandMark from '../components/BrandMark.svelte';

	let { current, children }: { current?: 'rules'; children: Snippet } = $props();

	const playOrigin = HANDOFF_TARGET_ORIGIN ?? DEFAULT_PLAY_ORIGIN;
	const WIDTH = 'mx-auto w-full max-w-6xl px-3 sm:px-6';
	const footLink = 'text-content-muted underline-offset-4 hover:text-content hover:underline';

	const navItems = [
		{ id: 'arena' as const, path: '/arena', href: `${playOrigin}/arena`, label: m.nav_arena },
		{ id: 'play' as const, path: '/play', href: `${playOrigin}/play`, label: m.nav_play },
		{
			id: 'leaderboard' as const,
			path: '/leaderboard',
			href: `${playOrigin}/leaderboard`,
			label: m.nav_leaderboard,
		},
		{ id: 'rules' as const, path: '/rules', href: '/rules', label: m.nav_rules },
	];

	function handleExternalPlayLink(event: MouseEvent, path: string): void {
		if (peekGuestId() === null) return;
		event.preventDefault();
		window.location.assign(path);
	}

	onMount(() => {
		void retireServiceWorkers(() => false);
	});
</script>

{#snippet icon(id: 'arena' | 'play' | 'leaderboard' | 'rules')}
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

	<header class="sticky top-0 z-50 w-full border-b border-border bg-surface">
		<div class="{WIDTH} flex min-h-14 items-center justify-between gap-3 md:min-h-16">
			<div class="flex min-w-0 items-center gap-2 md:gap-6">
				<a
					href="/"
					aria-label={m.tv_title()}
					class="flex min-h-11 items-center gap-2 text-content no-underline focus-visible:focus-ring"
				>
					<BrandMark class="size-5 text-content" />
					<span class="text-base font-bold tracking-tight whitespace-nowrap">
						{m.nav_brand()}
					</span>
				</a>

				<nav aria-label={m.nav_primary()} class="flex items-center gap-1 max-sm:hidden">
					{#each navItems as item (item.id)}
						<a
							href={item.href}
							aria-current={current === item.id ? 'page' : undefined}
							onclick={item.id === 'rules'
								? undefined
								: (event) => handleExternalPlayLink(event, item.path)}
							class="flex min-h-11 items-center rounded-control px-3.5 text-base font-semibold no-underline transition-colors focus-visible:focus-ring
								{current === item.id ? 'bg-surface-hover text-content' : 'text-content-muted hover:text-content'}"
						>
							{item.label()}
						</a>
					{/each}
				</nav>
			</div>
		</div>
	</header>

	<main
		id="main"
		tabindex="-1"
		class="w-full flex-grow outline-none {WIDTH} py-6 max-sm:pb-24 sm:py-8"
	>
		{@render children()}
	</main>

	<footer
		aria-label={m.nav_footer_label()}
		class="w-full border-t border-border py-5 text-sm text-content-muted max-sm:mb-[calc(3.5625rem+env(safe-area-inset-bottom))]"
	>
		<div class="{WIDTH} flex flex-col gap-3">
			<div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
				<p class="m-0">{m.nav_footer_by()}</p>
				<p class="m-0 flex flex-wrap items-center gap-x-5 gap-y-1">
					<a class={footLink} href="/">{m.nav_footer_tv()}</a>
					<a
						class={footLink}
						href="https://www.amazon.com/dp/B0HL6K9N47/"
						target="_blank"
						rel="noopener noreferrer"
					>
						{m.tv_store()}
					</a>
					<a
						class={footLink}
						href="https://dicechess-tv.fortemate.com"
						target="_blank"
						rel="noopener noreferrer"
					>
						{m.nav_footer_docs()}
					</a>
					<a class={footLink} href="/rules">{m.nav_footer_rules()}</a>
					<a class={footLink} href="/licenses">{m.nav_footer_licenses()}</a>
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
		{#each navItems as item (item.id)}
			<a
				href={item.href}
				aria-current={current === item.id ? 'page' : undefined}
				onclick={item.id === 'rules'
					? undefined
					: (event) => handleExternalPlayLink(event, item.path)}
				class="flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-semibold no-underline transition-colors focus-visible:focus-ring
					{current === item.id ? 'text-content' : 'text-content-muted'}"
			>
				{@render icon(item.id)}
				{item.label()}
			</a>
		{/each}
	</nav>
</div>

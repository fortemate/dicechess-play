<script lang="ts">
	/* eslint-disable local/no-untranslated-text -- i18n debt: not yet migrated (#8) */
	// One player's HUD row on the game screen: identity on the left, clock on the right.
	// The clock is optional (bot games and unlimited live games have none).
	import { formatClock, isLowTime } from '#lib/live/clockFormat.js';
	import BotBadge from './BotBadge.svelte';
	import { m } from '#lib/paraglide/messages.js';

	interface Props {
		name: string;
		sub: string;
		/** This seat is a machine — renders the BOT badge next to the name (transparency, D.3). */
		bot?: boolean;
		/** This side is to move — highlights the strip (and clock, when present). */
		active?: boolean;
		/** Replaces `sub` with an animated thinking indicator (bot games). */
		thinking?: boolean;
		/** Remaining ms; omit (undefined) for games without clocks. */
		clockMs?: number;
		/** Settled rating as of game start (play-api #290); omit (undefined) when the server didn't
		 * send one — never render a placeholder in its place. */
		rating?: number;
		/** Links the name to the player's public profile. Omit to keep the name plain text — the
		 * caller only passes this once the game is over (#213), so the board stays free of
		 * accidental navigation mid-game. */
		href?: string;
		/** Denser row on phones (48px instead of 56px), for a screen that has to fit a full-width
		 * board above the fold; md+ is unaffected. */
		compact?: boolean;
		/** A link beside the player, e.g. "Challenge" next to a bot one is watching. The caller
		 * resolves the address and words the label. */
		action?: { href: string; label: string; describedAs?: string };
	}

	let {
		name,
		sub,
		bot = false,
		active = false,
		thinking = false,
		clockMs,
		href,
		rating,
		compact = false,
		action,
	}: Props = $props();

	const low = $derived(clockMs !== undefined && isLowTime(clockMs));
	const instanceId = $props.id();
	const ratingContextId = `${instanceId}-rating-context`;
</script>

<!-- min-h matches the strip's height with the clock pill (taller than the avatar),
     so the strip doesn't jump when clock state arrives after connect. -->
<div
	class="flex items-center gap-2.5 rounded-xl border bg-surface px-3 transition-colors
		{compact ? 'min-h-12 py-1 md:min-h-14 md:py-2' : 'min-h-14 py-2'}
		{active ? (low ? 'border-danger/50' : 'border-badge-accent/60') : 'border-border'}"
>
	<!-- With a link beside the player a phone has no room for the picture: the name comes first. -->
	<span
		class="h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-surface-hover text-content-muted {action
			? 'hidden sm:flex'
			: compact
				? 'flex max-md:portrait:hidden'
				: 'flex'}"
		aria-hidden="true"
	>
		<svg
			viewBox="0 0 24 24"
			class="h-[18px] w-[18px]"
			fill="none"
			stroke="currentColor"
			stroke-width="1.7"
			stroke-linecap="round"
		>
			<circle cx="12" cy="8" r="3.4" />
			<path d="M5 19.5c0-3.4 3-6 7-6s7 2.6 7 6" />
		</svg>
	</span>
	<span class="flex min-w-0 flex-col leading-tight">
		<span class="flex min-w-0 items-center gap-1.5">
			{#if href}
				<!-- href is caller-resolved (see live/[id]/+page.svelte's seatProfileHref); the rule can't
				     trace resolve() through a prop boundary. -->
				<!-- eslint-disable svelte/no-navigation-without-resolve -->
				<a
					{href}
					class="truncate text-sm font-semibold text-content hover:text-primary hover:underline"
				>
					{name}
				</a>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
			{:else}
				<b class="truncate text-sm font-semibold text-content">{name}</b>
			{/if}
			{#if rating !== undefined}
				<!-- Glicko-2 rating on the wire is a raw double (e.g. 1797.2144251082318, #235); whole
				     points are honest enough here, matching AccountPanel/LeaderboardRow. -->
				<small
					class="shrink-0 font-mono text-[11px] text-content-muted"
					title={m.common_rating_seat_estimate_context()}
					aria-describedby={ratingContextId}
				>
					· {Math.round(rating)}
				</small>
				<span id={ratingContextId} class="sr-only">{m.common_rating_seat_estimate_context()}</span>
			{/if}
			{#if bot}
				<BotBadge />
			{/if}
		</span>
		{#if thinking}
			<small class="animate-pulse text-[11px] text-content-muted italic">thinking…</small>
		{:else}
			<small class="truncate text-[11px] text-content-muted">{sub}</small>
		{/if}
	</span>
	{#if action}
		<!-- eslint-disable svelte/no-navigation-without-resolve -- the caller passes a resolved path -->
		<a
			href={action.href}
			aria-label={action.describedAs}
			class="ml-auto inline-flex min-h-11 shrink-0 items-center px-1 text-sm font-bold text-content underline underline-offset-4 focus-visible:focus-ring"
		>
			{action.label}
		</a>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	{/if}
	{#if clockMs !== undefined}
		<span
			class="{action
				? ''
				: 'ml-auto'} min-w-[92px] rounded-lg border px-2.5 py-0.5 text-right font-mono text-2xl font-bold tabular-nums transition-all
				{low
				? 'border-danger/50 bg-danger/15 text-danger'
				: active
					? 'border-badge-accent/60 bg-badge-accent/15 text-content shadow-[0_0_12px] shadow-badge-accent/25'
					: 'border-border bg-surface-hover/50 text-content'}"
			class:animate-pulse={active && low}
			aria-label="{name} clock: {formatClock(clockMs)}"
		>
			{formatClock(clockMs)}
		</span>
	{/if}
</div>

<script lang="ts">
	import { onMount } from 'svelte';
	import { afterNavigate, goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { HANDOFF_AUTO } from '#lib/handoff/config.js';
	import { m } from '#lib/paraglide/messages.js';
	import { SITE_ORIGIN } from '#lib/rules/seo.js';
	import { themeStore } from '#lib/stores/themeStore.svelte.js';
	import StorefrontPage from '../components/StorefrontPage.svelte';

	// Older installations can still launch at /. Following the brand link within the app
	// is an intentional visit to the storefront, so only redirect an initial navigation.
	afterNavigate(({ type }) => {
		if (
			!HANDOFF_AUTO &&
			type === 'enter' &&
			window.matchMedia('(display-mode: standalone)').matches
		) {
			void goto(resolve('/play'), { replaceState: true });
		}
	});

	// The storefront paints its own background, so it holds the browser-chrome colour while it is
	// shown. Through the store rather than by writing the meta directly: the store rewrites the
	// meta whenever the system setting changes, and a colour saved here on mount would be stale by
	// the time it is put back.
	onMount(() => themeStore.holdThemeColor('#10251f'));
</script>

<svelte:head>
	<title>{m.tv_title()}</title>
	<meta name="description" content={m.tv_intro()} />
	<meta property="og:title" content={m.tv_title()} />
	<meta property="og:type" content="website" />
	<meta property="og:image" content="{SITE_ORIGIN}/social-preview-1200x630.png" />
	<meta property="og:description" content={m.tv_intro()} />
</svelte:head>

<StorefrontPage playHref={resolve('/play')} licensesHref={resolve('/licenses')} />

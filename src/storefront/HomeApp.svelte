<script lang="ts">
	import '../app.css';
	import { onMount } from 'svelte';
	import { HANDOFF_TARGET_ORIGIN } from '#lib/handoff/config.js';
	import { peekGuestId } from '#lib/ingest/guestIdentity.js';
	import { retireServiceWorkers } from '#lib/pwaUpdate.js';
	import { DEFAULT_PLAY_ORIGIN } from '#lib/rules/seo.js';
	import { themeStore } from '#lib/stores/themeStore.svelte.js';
	import StorefrontPage from '../components/StorefrontPage.svelte';

	const playOrigin = HANDOFF_TARGET_ORIGIN ?? DEFAULT_PLAY_ORIGIN;

	function handlePlayClick(event: MouseEvent): void {
		if (peekGuestId() === null) return;
		event.preventDefault();
		window.location.assign('/play');
	}

	onMount(() => {
		const releaseTheme = themeStore.holdThemeColor('#10251f');
		void retireServiceWorkers(() => false);
		if (window.matchMedia?.('(display-mode: standalone)').matches) {
			window.location.replace('/play');
		}
		return releaseTheme;
	});
</script>

<StorefrontPage
	playHref="{playOrigin}/play"
	licensesHref="/licenses"
	onPlayClick={handlePlayClick}
/>

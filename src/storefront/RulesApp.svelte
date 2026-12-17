<script lang="ts">
	import '../app.css';
	import { HANDOFF_TARGET_ORIGIN } from '#lib/handoff/config.js';
	import { DEFAULT_PLAY_ORIGIN } from '#lib/rules/seo.js';
	import { themeStore } from '#lib/stores/themeStore.svelte.js';
	import RulesPage from '../components/RulesPage.svelte';
	import StorefrontShell from './StorefrontShell.svelte';

	const playOrigin = HANDOFF_TARGET_ORIGIN ?? DEFAULT_PLAY_ORIGIN;

	$effect(() => {
		// Subscribe theme store updates on the root document element after hydration.
		themeStore.reload();
	});
</script>

<StorefrontShell current="rules">
	<RulesPage playHref="{playOrigin}/play" tableHref="{playOrigin}/play?tab=table" />
</StorefrontShell>

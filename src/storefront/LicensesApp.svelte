<script lang="ts">
	import '../app.css';
	import { themeStore } from '#lib/stores/themeStore.svelte.js';
	import LicensesPage from '../components/LicensesPage.svelte';
	import StorefrontShell from './StorefrontShell.svelte';

	$effect(() => {
		// Subscribe theme store updates on the root document element after hydration.
		themeStore.reload();
	});
</script>

<StorefrontShell>
	<LicensesPage rulesHref="/rules" />
</StorefrontShell>

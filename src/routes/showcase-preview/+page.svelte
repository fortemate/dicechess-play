<script lang="ts">
	/* eslint-disable local/no-untranslated-text -- developer-only fixture preview harness (#60) */
	import ShowcaseShell from '../../components/showcase/ShowcaseShell.svelte';
	import { allFixtures } from '../../components/showcase/fixtures';
	import type { ShowcaseIntent, ShowcaseState } from '../../components/showcase/types';
	import { chromeStore } from '#lib/stores/chromeStore.svelte.js';

	let selectedKey = $state<string>('open-white');
	let customState = $state<ShowcaseState | null>(null);
	let claimTimer: ReturnType<typeof setTimeout> | undefined;

	const currentState = $derived(
		customState ?? allFixtures[selectedKey] ?? allFixtures['open-white'],
	);

	function selectFixture(key: string) {
		if (claimTimer) {
			clearTimeout(claimTimer);
			claimTimer = undefined;
		}
		selectedKey = key;
		customState = null;
	}

	$effect(() => () => {
		if (claimTimer) clearTimeout(claimTimer);
	});

	// The real home page hides the app chrome (header, footer, mobile nav) while the table is on
	// screen; mirror it so the preview shows the layout visitors get — on phones especially.
	$effect(() => {
		chromeStore.zen = true;
		return () => {
			chromeStore.zen = false;
		};
	});

	function handleIntent(intent: ShowcaseIntent) {
		console.log('[ShowcasePreview] Received intent:', intent);

		switch (intent.type) {
			case 'claim':
				// Simulate claim -> claiming -> live
				selectFixture('claiming');
				if (claimTimer) clearTimeout(claimTimer);
				claimTimer = setTimeout(() => {
					selectFixture('live-player-white-turn');
				}, 1200);
				break;
			case 'resign':
				selectFixture('finishing-mate');
				break;
			case 'promote':
			case 'cancel-promotion':
				// Either way the pawn's turn is over for the harness: back to a plain live turn.
				selectFixture('live-player-white-turn');
				break;
			case 'retry':
				selectFixture('live-player-white-turn');
				break;
			case 'reset-now':
				selectFixture('reset');
				break;
			case 'move':
				console.log('[ShowcasePreview] Move:', intent.orig, '->', intent.dest);
				break;
			case 'navigate-play':
				break;
		}
	}
</script>

<!-- Development / Reviewer Fixture Switcher Toolbar -->
<div
	class="sticky top-0 z-50 flex flex-wrap items-center gap-1.5 border-b border-border bg-surface-hover/95 px-3 py-1.5 text-xs backdrop-blur-md"
>
	<span class="font-bold text-primary mr-1">Preview Fixture:</span>
	{#each Object.keys(allFixtures) as key (key)}
		<button
			type="button"
			onclick={() => selectFixture(key)}
			class="rounded px-2 py-0.5 font-mono text-[11px] transition-colors {selectedKey === key &&
			!customState
				? 'bg-primary text-primary-content font-bold shadow-sm'
				: 'bg-surface text-content-muted hover:text-content hover:bg-surface-hover border border-border'}"
		>
			{key}
		</button>
	{/each}
</div>

<h1 class="sr-only">Showcase preview</h1>
<ShowcaseShell state={currentState} onIntent={handleIntent} title="Showcase preview — Dice Chess" />

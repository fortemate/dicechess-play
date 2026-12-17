<script lang="ts">
	/* eslint-disable local/no-untranslated-text -- i18n debt: not yet migrated (#8) */
	import { resolve } from '$app/paths';
	import { CANONICAL_ORIGIN, SITE_ORIGIN } from '#lib/rules/seo.js';
	import LicensesPage from '../../components/LicensesPage.svelte';
</script>

<svelte:head>
	<title>Open Source Licenses & Disclosures | Dice Chess Play</title>
	<meta
		name="description"
		content="Open source license disclosures for the Dice Chess play client, Chessground, the Dice Chess engine, and bundled third-party assets."
	/>
	<link rel="canonical" href="{CANONICAL_ORIGIN}/licenses" />
	<link rel="alternate" hreflang="en" href="{CANONICAL_ORIGIN}/licenses" />
	<link rel="alternate" hreflang="x-default" href="{CANONICAL_ORIGIN}/licenses" />
	<meta property="og:type" content="article" />

	<meta property="og:site_name" content="Dice Chess — Play" />

	<meta property="og:title" content="Open Source Licenses & Disclosures" />

	<meta
		property="og:description"
		content="Open source license disclosures for the Dice Chess play client, Chessground, the Dice Chess engine, and bundled third-party assets."
	/>
	<meta property="og:url" content="{SITE_ORIGIN}/licenses" />
	<meta property="og:image" content="{SITE_ORIGIN}/social-preview-1200x630.png" />
	<meta property="og:image:width" content="1200" />
	<meta property="og:image:height" content="630" />
	<meta property="og:image:alt" content="Fortemate" />
	<meta name="twitter:card" content="summary_large_image" />
</svelte:head>

<LicensesPage rulesHref={resolve('/rules')} />

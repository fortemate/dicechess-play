<script lang="ts">
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import { CANONICAL_ORIGIN, SITE_ORIGIN } from '#lib/rules/seo.js';
	import RulesPage from '../../components/RulesPage.svelte';
</script>

<svelte:head>
	<title>{m.rules_meta_title()}</title>
	<meta name="description" content={m.rules_meta_description()} />
	<link rel="canonical" href="{CANONICAL_ORIGIN}/rules" />
	<link rel="alternate" hreflang="en" href="{CANONICAL_ORIGIN}/rules" />
	<link rel="alternate" hreflang="x-default" href="{CANONICAL_ORIGIN}/rules" />
	<meta property="og:type" content="article" />
	<meta property="og:site_name" content="Dice Chess — Play" />
	<meta property="og:title" content={m.rules_og_title()} />
	<meta property="og:description" content={m.rules_og_description()} />
	<meta property="og:url" content="{SITE_ORIGIN}/rules" />
	<meta property="og:image" content="{SITE_ORIGIN}/social-preview-1200x630.png" />
	<meta property="og:image:width" content="1200" />
	<meta property="og:image:height" content="630" />
	<meta property="og:image:alt" content="Fortemate" />
	<meta name="twitter:card" content="summary_large_image" />
</svelte:head>

<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved base with query -->
<RulesPage playHref={resolve('/play')} tableHref={`${resolve('/play')}?tab=table`} />

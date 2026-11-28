<script lang="ts">
	// The rules of the Dice Chess dialect this site plays (#254). Every rule stated here is
	// verified against the engine's actual behavior (dicechess-engine-scala) and play-api's
	// server rules — when in doubt, the engine is the source of truth, not other sites' docs.
	//
	// Laid out as an article with its table of contents (#304): beside the text on a wide
	// screen, where it follows the scroll and marks the section being read, and folded into
	// "On this page" on a narrow one. The wording and the section anchors are the page's
	// contract with search engines and inbound links; the layout never changes them.
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
	import { resolve } from '$app/paths';
	import { CANONICAL_ORIGIN, SITE_ORIGIN } from '#lib/rules/seo.js';
	import { getPieceImage } from '#lib/utils/getPieceImage.js';
	import Button from '../../components/ui/Button.svelte';
	import Card from '../../components/ui/Card.svelte';

	const sections = [
		{ id: 'glance', title: m.rules_section_glance_title },
		{ id: 'dice', title: m.rules_section_dice_title },
		{ id: 'turns', title: m.rules_section_turns_title },
		{ id: 'winning', title: m.rules_section_winning_title },
		{ id: 'no-check', title: m.rules_section_no_check_title },
		{ id: 'special-moves', title: m.rules_section_special_moves_title },
		{ id: 'draws', title: m.rules_section_draws_title },
		{ id: 'time', title: m.rules_section_time_title },
		{ id: 'fair-dice', title: m.rules_section_fair_dice_title },
		{ id: 'dialects', title: m.rules_section_dialects_title },
	] as const;

	/** The roll of the illustration: one die of each of three piece types. */
	const ROLL = ['P', 'N', 'B'] as const;

	const SECTION = 'flex scroll-mt-20 flex-col gap-3.5 border-t border-border pt-7';
	const H2 =
		'm-0 font-display text-2xl leading-tight font-normal tracking-tight text-content md:text-3xl';
	const H3 = 'm-0 font-bold text-content';
	const P = 'm-0 leading-relaxed text-content';
	const LINK = 'font-semibold text-primary underline hover:text-primary-hover';
	const LIST = 'm-0 flex list-disc flex-col gap-2 pl-5 leading-relaxed text-content';
	const CALLOUTS = 'm-0 flex list-none flex-col gap-3 p-0';
	const CALLOUT =
		'rounded-r-xl border-l-[3px] border-primary bg-surface px-4 py-3.5 leading-relaxed text-content';
	const STEP =
		'flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-content tabular-nums';

	/** The section being read: the last one whose heading has passed the top of the window. */
	let current = $state<string>(sections[0].id);

	onMount(() => {
		const mark = () => {
			let reading: string = sections[0].id;
			for (const { id } of sections) {
				const top = document.getElementById(id)?.getBoundingClientRect().top;
				if (top !== undefined && top <= 96) reading = id;
			}
			current = reading;
		};
		mark();
		window.addEventListener('scroll', mark, { passive: true });
		return () => window.removeEventListener('scroll', mark);
	});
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

{#snippet contents()}
	<ul class="m-0 flex list-none flex-col p-0">
		{#each sections as s (s.id)}
			{@const reading = current === s.id}
			<li>
				<a
					href="#{s.id}"
					aria-current={reading ? 'location' : undefined}
					class="flex min-h-11 items-center border-l-[3px] px-3 py-1.5 leading-snug no-underline transition-colors focus-visible:focus-ring
						{reading
						? 'border-primary font-bold text-content'
						: 'border-border font-medium text-content-muted hover:text-content'}"
				>
					{s.title()}
				</a>
			</li>
		{/each}
	</ul>
{/snippet}

<div class="flex w-full flex-col gap-x-16 gap-y-8 lg:flex-row lg:items-start">
	<nav
		aria-label={m.rules_toc_label()}
		class="sticky top-20 -m-1 max-h-[calc(100dvh-6rem)] w-66 shrink-0 overflow-y-auto p-1 max-lg:hidden"
	>
		<p class="m-0 px-3 pb-2 text-xs font-bold tracking-widest text-content-muted uppercase">
			{m.rules_toc_heading()}
		</p>
		{@render contents()}
		<Button variant="primary" size="lg" block href={resolve('/play')} class="mt-5">
			{m.rules_toc_play()}
		</Button>
	</nav>

	<article class="flex w-full max-w-3xl min-w-0 flex-col gap-10">
		<header class="flex flex-col gap-4">
			<p class="m-0 text-xs font-bold tracking-widest text-content-muted uppercase">
				{m.nav_rules()}
			</p>
			<h1
				class="m-0 font-display text-4xl leading-tight font-normal tracking-tight text-content md:text-5xl"
			>
				{m.rules_heading()}
			</h1>
			<p class="m-0 text-lg leading-relaxed text-content">
				<ParaglideMessage message={m.rules_intro_p1}>
					{#snippet link({ children })}
						<a class={LINK} href={resolve('play')}>{@render children?.()}</a>
					{/snippet}
				</ParaglideMessage>
			</p>

			<div class="flex flex-col gap-4 lg:hidden">
				<Button variant="primary" size="lg" block href={resolve('/play')}>
					{m.rules_toc_play()}
				</Button>
				<details class="rounded-card border border-border bg-surface">
					<summary
						class="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-card px-4 font-bold text-content focus-visible:focus-ring"
					>
						{m.rules_toc_heading()}
						<span class="font-semibold text-content-muted">
							{m.rules_toc_count({ count: sections.length })}
						</span>
					</summary>
					<nav aria-label={m.rules_toc_label()} class="px-1 pb-2">
						{@render contents()}
					</nav>
				</details>
			</div>

			<Card as="div" padding="lg" class="flex flex-wrap items-center gap-x-6 gap-y-4">
				<figure class="m-0 contents">
					<div role="img" aria-label={m.rules_roll_alt()} class="flex gap-2.5">
						{#each ROLL as piece (piece)}
							<span
								class="flex size-16 items-center justify-center rounded-xl border-[3px] border-board-dark bg-dice-surface sm:size-19"
							>
								<img src={getPieceImage(piece)} alt="" class="size-12 sm:size-14" />
							</span>
						{/each}
					</div>
					<figcaption class="min-w-52 flex-1 text-content-muted">
						<strong class="block text-lg text-content">{m.rules_roll_title()}</strong>
						{m.rules_roll_text()}
					</figcaption>
				</figure>
			</Card>
		</header>

		<section id="glance" class="flex scroll-mt-20 flex-col gap-4">
			<h2 class={H2}>{m.rules_section_glance_title()}</h2>

			<ol class="m-0 grid list-none gap-3 p-0 sm:grid-cols-2">
				<li class="flex gap-3 rounded-xl bg-surface-hover p-4 leading-relaxed text-content">
					<span aria-hidden="true" class={STEP}>1</span>
					<span>{m.rules_glance_li1()}</span>
				</li>

				<li class="flex gap-3 rounded-xl bg-surface-hover p-4 leading-relaxed text-content">
					<span aria-hidden="true" class={STEP}>2</span>
					<span>
						<ParaglideMessage message={m.rules_glance_li2}>
							{#snippet b({ children })}
								<b>{@render children?.()}</b>
							{/snippet}
						</ParaglideMessage>
					</span>
				</li>
				<li class="flex gap-3 rounded-xl bg-surface-hover p-4 leading-relaxed text-content">
					<span aria-hidden="true" class={STEP}>3</span>
					<span>
						<ParaglideMessage message={m.rules_glance_li3}>
							{#snippet b({ children })}
								<b>{@render children?.()}</b>
							{/snippet}
						</ParaglideMessage>
					</span>
				</li>
				<li class="flex gap-3 rounded-xl bg-surface-hover p-4 leading-relaxed text-content">
					<span aria-hidden="true" class={STEP}>4</span>
					<span>
						<ParaglideMessage message={m.rules_glance_li4}>
							{#snippet b({ children })}
								<b>{@render children?.()}</b>
							{/snippet}
						</ParaglideMessage>
					</span>
				</li>
			</ol>
		</section>

		<section id="dice" class={SECTION}>
			<h2 class={H2}>{m.rules_section_dice_title()}</h2>
			<p class={P}>
				<ParaglideMessage message={m.rules_dice_p1}>
					{#snippet i({ children })}
						<i>{@render children?.()}</i>
					{/snippet}
					{#snippet em({ children })}
						<em>{@render children?.()}</em>
					{/snippet}
				</ParaglideMessage>
			</p>
			<p class={P}>
				<ParaglideMessage message={m.rules_dice_p2}>
					{#snippet i({ children })}
						<i>{@render children?.()}</i>
					{/snippet}
					{#snippet link({ children })}
						<a class={LINK} href="#special-moves">
							{@render children?.()}
						</a>
					{/snippet}
				</ParaglideMessage>
			</p>
		</section>

		<section id="turns" class={SECTION}>
			<h2 class={H2}>
				{m.rules_section_turns_title()}
			</h2>
			<p class={P}>
				<ParaglideMessage message={m.rules_turns_p1}>
					{#snippet b({ children })}
						<b>{@render children?.()}</b>
					{/snippet}
				</ParaglideMessage>
			</p>
			<p class={P}>
				<ParaglideMessage message={m.rules_turns_p2}>
					{#snippet i({ children })}
						<i>{@render children?.()}</i>
					{/snippet}
				</ParaglideMessage>
			</p>
			<ul class={CALLOUTS}>
				<li class={CALLOUT}>
					<ParaglideMessage message={m.rules_turns_li1}>
						{#snippet b({ children })}
							<b>{@render children?.()}</b>
						{/snippet}
					</ParaglideMessage>
				</li>
				<li class={CALLOUT}>
					<ParaglideMessage message={m.rules_turns_li2}>
						{#snippet b({ children })}
							<b>{@render children?.()}</b>
						{/snippet}
						{#snippet i({ children })}
							<i>{@render children?.()}</i>
						{/snippet}
					</ParaglideMessage>
				</li>
				<li class={CALLOUT}>
					<ParaglideMessage message={m.rules_turns_li3}>
						{#snippet b({ children })}
							<b>{@render children?.()}</b>
						{/snippet}
					</ParaglideMessage>
				</li>
			</ul>
		</section>

		<section id="winning" class={SECTION}>
			<h2 class={H2}>{m.rules_section_winning_title()}</h2>
			<p class={P}>{m.rules_winning_intro()}</p>
			<ul class={CALLOUTS}>
				<li class={CALLOUT}>
					<ParaglideMessage message={m.rules_winning_li1}>
						{#snippet b({ children })}
							<b>{@render children?.()}</b>
						{/snippet}
					</ParaglideMessage>
				</li>
				<li class={CALLOUT}>
					<ParaglideMessage message={m.rules_winning_li2}>
						{#snippet b({ children })}
							<b>{@render children?.()}</b>
						{/snippet}
					</ParaglideMessage>
				</li>
				<li class={CALLOUT}>
					<ParaglideMessage message={m.rules_winning_li3}>
						{#snippet b({ children })}
							<b>{@render children?.()}</b>
						{/snippet}
						{#snippet link({ children })}
							<a class={LINK} href="#time">{@render children?.()}</a>
						{/snippet}
					</ParaglideMessage>
				</li>
			</ul>
		</section>

		<section id="no-check" class={SECTION}>
			<h2 class={H2}>{m.rules_section_no_check_title()}</h2>
			<p class={P}>
				{m.rules_no_check_p1()}
			</p>
			<ul class={LIST}>
				<li>{m.rules_no_check_li1()}</li>
				<li>{m.rules_no_check_li2()}</li>
				<li>{m.rules_no_check_li3()}</li>
				<li>{m.rules_no_check_li4()}</li>
			</ul>
			<p class={P}>
				{m.rules_no_check_p2()}
			</p>
		</section>

		<section id="special-moves" class={SECTION}>
			<h2 class={H2}>
				{m.rules_section_special_moves_title()}
			</h2>
			<div class="flex flex-col gap-2.5">
				<h3 class={H3}>{m.rules_special_moves_castling_title()}</h3>
				<p class={P}>
					<ParaglideMessage message={m.rules_special_moves_castling_p}>
						{#snippet b({ children })}
							<b>{@render children?.()}</b>
						{/snippet}
						{#snippet i({ children })}
							<i>{@render children?.()}</i>
						{/snippet}
					</ParaglideMessage>
				</p>
			</div>
			<div class="flex flex-col gap-2.5">
				<h3 class={H3}>{m.rules_special_moves_promotion_title()}</h3>
				<p class={P}>
					<ParaglideMessage message={m.rules_special_moves_promotion_p}>
						{#snippet i({ children })}
							<i>{@render children?.()}</i>
						{/snippet}
					</ParaglideMessage>
				</p>
			</div>
			<div class="flex flex-col gap-2.5">
				<h3 class={H3}>{m.rules_special_moves_en_passant_title()}</h3>
				<p class={P}>
					<ParaglideMessage message={m.rules_special_moves_en_passant_p}>
						{#snippet b({ children })}
							<b>{@render children?.()}</b>
						{/snippet}
						{#snippet i({ children })}
							<i>{@render children?.()}</i>
						{/snippet}
					</ParaglideMessage>
				</p>
			</div>
		</section>

		<section id="draws" class={SECTION}>
			<h2 class={H2}>{m.rules_section_draws_title()}</h2>
			<div class="flex flex-col gap-2.5">
				<h3 class={H3}>{m.rules_draws_agreement_title()}</h3>
				<p class={P}>
					<ParaglideMessage message={m.rules_draws_agreement_p}>
						{#snippet b({ children })}
							<b>{@render children?.()}</b>
						{/snippet}
					</ParaglideMessage>
				</p>
			</div>
			<div class="flex flex-col gap-2.5">
				<h3 class={H3}>{m.rules_draws_auto_title()}</h3>
				<p class={P}>
					<ParaglideMessage message={m.rules_draws_auto_p1}>
						{#snippet b({ children })}
							<b>{@render children?.()}</b>
						{/snippet}
					</ParaglideMessage>
				</p>
				<p class={P}>
					<ParaglideMessage message={m.rules_draws_auto_p2}>
						{#snippet b({ children })}
							<b>{@render children?.()}</b>
						{/snippet}
					</ParaglideMessage>
				</p>
			</div>
		</section>

		<section id="time" class={SECTION}>
			<h2 class={H2}>{m.rules_section_time_title()}</h2>
			<ul class={LIST}>
				<li>{m.rules_time_li1()}</li>
				<li>
					<ParaglideMessage message={m.rules_time_li2}>
						{#snippet b({ children })}
							<b>{@render children?.()}</b>
						{/snippet}
					</ParaglideMessage>
				</li>
				<li>{m.rules_time_li3()}</li>
				<li>{m.rules_time_li4()}</li>
				<li>
					<ParaglideMessage message={m.rules_time_li5}>
						{#snippet b({ children })}
							<b>{@render children?.()}</b>
						{/snippet}
					</ParaglideMessage>
				</li>
				<li>{m.rules_time_li6()}</li>
			</ul>
		</section>

		<section id="fair-dice" class={SECTION}>
			<h2 class={H2}>{m.rules_section_fair_dice_title()}</h2>
			<p class={P}>{m.rules_fair_dice_p1()}</p>

			<p class={P}>
				<ParaglideMessage message={m.rules_fair_dice_p2}>
					{#snippet link({ children })}
						<a class={LINK} href="https://bots.fortemate.com/provably-fair/" rel="external">
							{@render children?.()}
						</a>
					{/snippet}
				</ParaglideMessage>
			</p>
		</section>

		<section id="dialects" class={SECTION}>
			<h2 class={H2}>{m.rules_section_dialects_title()}</h2>
			<p class={P}>
				<ParaglideMessage message={m.rules_dialects_p1}>
					{#snippet link({ children })}
						<a class={LINK} href="https://github.com/fortemate/dicechess-engine" rel="external">
							{@render children?.()}
						</a>
					{/snippet}
				</ParaglideMessage>
			</p>
			<ul class={CALLOUTS}>
				<li class={CALLOUT}>
					<ParaglideMessage message={m.rules_dialects_li1}>
						{#snippet b({ children })}
							<b>{@render children?.()}</b>
						{/snippet}
					</ParaglideMessage>
				</li>
				<li class={CALLOUT}>
					<ParaglideMessage message={m.rules_dialects_li2}>
						{#snippet b({ children })}
							<b>{@render children?.()}</b>
						{/snippet}
					</ParaglideMessage>
				</li>
				<li class={CALLOUT}>
					<ParaglideMessage message={m.rules_dialects_li3}>
						{#snippet b({ children })}
							<b>{@render children?.()}</b>
						{/snippet}
					</ParaglideMessage>
				</li>
			</ul>
			<p class={P}>
				<ParaglideMessage message={m.rules_dialects_p2}>
					{#snippet link({ children })}
						<a
							class={LINK}
							href="https://github.com/fortemate/dicechess-play/issues"
							rel="external"
						>
							{@render children?.()}
						</a>
					{/snippet}
				</ParaglideMessage>
			</p>
		</section>

		<section
			aria-labelledby="rules-cta"
			class="flex flex-col gap-3 rounded-card bg-primary p-6 text-primary-content sm:p-7"
		>
			<h2 id="rules-cta" class="m-0 font-display text-3xl font-normal tracking-tight">
				{m.rules_cta_title()}
			</h2>
			<p class="m-0 max-w-xl leading-relaxed">
				{m.rules_cta_p()}
			</p>
			<div class="mt-2 flex flex-wrap items-center gap-3">
				<a
					href={resolve('play')}
					class="inline-flex min-h-12 items-center justify-center rounded-control bg-surface px-5 font-bold text-content no-underline focus-visible:focus-ring"
				>
					{m.rules_cta_play_now()}
				</a>
				<!-- eslint-disable svelte/no-navigation-without-resolve -- resolved, with the tab of open tables -->
				<a
					href="{resolve('/play')}?tab=table"
					class="inline-flex min-h-12 items-center justify-center rounded-control border border-primary-content px-5 font-bold text-primary-content no-underline focus-visible:focus-ring"
				>
					{m.rules_cta_play_human()}
				</a>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
			</div>
		</section>
	</article>
</div>

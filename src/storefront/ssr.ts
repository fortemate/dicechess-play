import { render } from 'svelte/server';
import { HANDOFF_TARGET_ORIGIN } from '#lib/handoff/config.js';
import { m } from '#lib/paraglide/messages.js';
import {
	CANONICAL_ORIGIN,
	DEFAULT_PLAY_ORIGIN,
	SITE_ORIGIN,
	renderRobotsTxt,
	renderSitemapXml,
} from '#lib/rules/seo.js';
import HomeApp from './HomeApp.svelte';
import LicensesApp from './LicensesApp.svelte';
import RulesApp from './RulesApp.svelte';

export interface RenderedStorefrontPage {
	body: string;
	head: string;
}

export function renderStorefrontPages(): {
	home: RenderedStorefrontPage;
	rules: RenderedStorefrontPage;
	licenses: RenderedStorefrontPage;
	robotsTxt: string;
	sitemapXml: string;
	siteOrigin: string;
	canonicalOrigin: string;
	targetOrigin: string;
	meta: {
		homeTitle: string;
		homeDescription: string;
		rulesTitle: string;
		rulesDescription: string;
		rulesOgTitle: string;
		rulesOgDescription: string;
	};
} {
	return {
		home: render(HomeApp),
		rules: render(RulesApp),
		licenses: render(LicensesApp),
		robotsTxt: renderRobotsTxt(SITE_ORIGIN),
		sitemapXml: renderSitemapXml(SITE_ORIGIN, CANONICAL_ORIGIN),
		siteOrigin: SITE_ORIGIN,
		canonicalOrigin: CANONICAL_ORIGIN,
		targetOrigin: HANDOFF_TARGET_ORIGIN ?? DEFAULT_PLAY_ORIGIN,
		meta: {
			homeTitle: m.tv_title(),
			homeDescription: m.tv_intro(),
			rulesTitle: m.rules_meta_title(),
			rulesDescription: m.rules_meta_description(),
			rulesOgTitle: m.rules_og_title(),
			rulesOgDescription: m.rules_og_description(),
		},
	};
}

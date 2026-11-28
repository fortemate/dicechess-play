import { afterEach, describe, expect, it, vi } from 'vitest';
import { tick } from 'svelte';
import { cleanup, render } from '@testing-library/svelte';

/*
 * The rules page (#254) is a prerendered static content page. These tests pin the section
 * skeleton (so in-page anchors keep working) and the head it owns (title/canonical/hreflang —
 * the whole point of prerendering it). Wording is deliberately NOT pinned: the owner edits copy
 * without touching tests.
 *
 * The table of contents (#304) is rendered twice, beside the article for a wide screen and
 * folded into "On this page" for a narrow one; CSS shows one of them. Both must list every
 * section, and both mark the section being read.
 */
vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`),
}));

import RulesEn from './+page.svelte';

const sectionIds = (container: HTMLElement) =>
	Array.from(container.querySelectorAll('section[id]')).map((s) => s.id);

const headLink = (rel: string, hreflang?: string) =>
	document.head.querySelector(
		hreflang ? `link[rel="${rel}"][hreflang="${hreflang}"]` : `link[rel="${rel}"]`,
	) as HTMLLinkElement | null;

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe('rules page', () => {
	it('has at least ten sections, each with a stable id', () => {
		const en = render(RulesEn);
		expect(sectionIds(en.container).length).toBeGreaterThanOrEqual(10);
	});

	it('owns a complete head: title, canonical, hreflang alternates', () => {
		render(RulesEn);

		expect(document.title).toContain('Dice Chess Rules');
		expect(headLink('canonical')?.href).toBe('https://fortemate.com/rules');
		expect(headLink('alternate', 'x-default')?.href).toBe('https://fortemate.com/rules');
		expect(
			document.head.querySelector('meta[property="og:title"]')?.getAttribute('content'),
		).toContain('Dice Chess Rules');
	});

	it('links into the game', () => {
		const en = render(RulesEn);
		expect(en.container.querySelector('a[href="/play"]')).not.toBeNull();
	});

	it('has one page title', () => {
		const en = render(RulesEn);
		expect(en.container.querySelectorAll('h1')).toHaveLength(1);
	});

	it('lists every section in both tables of contents, in page order', () => {
		const en = render(RulesEn);
		const ids = sectionIds(en.container);
		const navs = Array.from(en.container.querySelectorAll('nav'));

		expect(navs).toHaveLength(2);
		for (const nav of navs) {
			const targets = Array.from(nav.querySelectorAll('a[href^="#"]')).map((a) =>
				a.getAttribute('href')?.slice(1),
			);
			expect(targets).toEqual(ids);
		}
	});

	it('keeps the folded table of contents closed until it is opened', () => {
		const en = render(RulesEn);
		expect(en.container.querySelector('details')?.hasAttribute('open')).toBe(false);
	});

	it('marks the first section as the one being read before any scrolling', () => {
		// jsdom lays nothing out and reports every top as 0; a page at its top has them below.
		vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: 500 } as DOMRect);
		const en = render(RulesEn);
		const marked = Array.from(en.container.querySelectorAll('[aria-current="location"]'));

		expect(marked.map((a) => a.getAttribute('href'))).toEqual(['#glance', '#glance']);
	});

	it('moves the mark to the last section whose top has passed the top of the window', async () => {
		const en = render(RulesEn);
		const tops: Record<string, number> = { glance: -900, dice: -400, turns: 40, winning: 700 };
		for (const section of en.container.querySelectorAll<HTMLElement>('section[id]')) {
			section.getBoundingClientRect = () => ({ top: tops[section.id] ?? 2000 }) as DOMRect;
		}

		window.dispatchEvent(new Event('scroll'));
		await tick();

		const marked = Array.from(en.container.querySelectorAll('[aria-current="location"]'));
		expect(marked.map((a) => a.getAttribute('href'))).toEqual(['#turns', '#turns']);
	});

	it('names the illustration of a roll and hides its three images from assistive technology', () => {
		const en = render(RulesEn);
		const roll = en.container.querySelector('[role="img"]');

		expect(roll?.getAttribute('aria-label')).toBeTruthy();
		expect(Array.from(roll?.querySelectorAll('img') ?? []).map((i) => i.alt)).toEqual(['', '', '']);
	});

	it('turns the rule lists that open with a statement into call-out rows', () => {
		const en = render(RulesEn);
		for (const id of ['turns', 'winning', 'dialects']) {
			const items = Array.from(en.container.querySelectorAll(`#${id} li`));
			expect(items.length).toBeGreaterThan(0);
			for (const item of items) expect(item.firstElementChild?.tagName).toBe('B');
		}
	});
});

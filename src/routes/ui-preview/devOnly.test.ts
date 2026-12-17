import { describe, expect, it } from 'vitest';

import { renderSitemapXml } from '#lib/rules/seo.js';
import { refuseOutsideDev } from './devOnly';

// The primitives preview is a development tool (#252). What matters outside the dev server is
// that the route does not exist for a visitor: its `load` refuses it through this guard, and
// the sitemap does not list it.
describe('/ui-preview', () => {
	it('loads in the dev server', () => {
		expect(() => refuseOutsideDev(true)).not.toThrow();
	});

	it('is "not found" in a production build', () => {
		expect(() => refuseOutsideDev(false)).toThrow(expect.objectContaining({ status: 404 }));
	});

	it('is not listed in the sitemap on either origin', async () => {
		const { readFileSync } = await import('node:fs');
		const route = readFileSync('src/routes/ui-preview/+page.ts', 'utf-8');
		expect(route).toContain("import { dev } from '$app/env';");
		expect(route).toContain('refuseOutsideDev(dev);');
		expect(renderSitemapXml('https://fortemate.com', 'https://fortemate.com')).not.toContain(
			'ui-preview',
		);
		expect(renderSitemapXml('https://play.fortemate.com', 'https://fortemate.com')).not.toContain(
			'ui-preview',
		);
	});
});

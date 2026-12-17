import { renderSitemapXml } from '#lib/rules/seo.js';

export const prerender = true;

export function GET() {
	return new Response(renderSitemapXml(), {
		headers: { 'Content-Type': 'application/xml; charset=utf-8' },
	});
}

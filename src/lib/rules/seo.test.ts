import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stripDefaultHead } from '../../hooks.server';
import {
	DEFAULT_SITE_ORIGIN,
	isPlayOrigin,
	normalizeSiteOrigin,
	renderRobotsTxt,
	renderSitemapXml,
	rewriteDefaultHead,
} from './seo';

afterEach(() => {
	vi.unstubAllEnvs();
	vi.resetModules();
});

describe('normalizeSiteOrigin', () => {
	it('falls back when omitted or blank', () => {
		expect(normalizeSiteOrigin(undefined)).toBe(DEFAULT_SITE_ORIGIN);
		expect(normalizeSiteOrigin('')).toBe(DEFAULT_SITE_ORIGIN);
		expect(normalizeSiteOrigin('   ')).toBe(DEFAULT_SITE_ORIGIN);
	});

	it('strips trailing slashes and paths, leaving origin only', () => {
		expect(normalizeSiteOrigin('https://play.fortemate.com/')).toBe('https://play.fortemate.com');
		expect(normalizeSiteOrigin('https://play.fortemate.com/play?x=1')).toBe(
			'https://play.fortemate.com',
		);
		expect(normalizeSiteOrigin('http://127.0.0.1:4174/')).toBe('http://127.0.0.1:4174');
	});

	it('rejects malformed or non-HTTP(S) values', () => {
		expect(() => normalizeSiteOrigin('play.fortemate.com')).toThrow(/Invalid site origin/);
		expect(() => normalizeSiteOrigin('ftp://play.fortemate.com')).toThrow(/Invalid site origin/);
	});
});

describe('isPlayOrigin', () => {
	it('identifies dedicated play subdomains', () => {
		expect(isPlayOrigin('https://play.fortemate.com')).toBe(true);
		expect(isPlayOrigin('http://play.localhost:4174')).toBe(true);
		expect(isPlayOrigin('https://fortemate.com')).toBe(false);
		expect(isPlayOrigin('http://127.0.0.1:4173')).toBe(false);
	});
});

describe('renderRobotsTxt and renderSitemapXml', () => {
	it('renders the storefront sitemap and robots.txt for the root domain', () => {
		expect(renderRobotsTxt('https://fortemate.com')).toBe(
			'User-agent: *\nAllow: /\n\nSitemap: https://fortemate.com/sitemap.xml\n',
		);
		const sitemap = renderSitemapXml('https://fortemate.com', 'https://fortemate.com');
		expect(sitemap).toContain('<loc>https://fortemate.com/</loc>');
		expect(sitemap).toContain('<loc>https://fortemate.com/rules</loc>');
		expect(sitemap).toContain('<loc>https://fortemate.com/licenses</loc>');
	});

	it('renders self-contained play.fortemate.com metadata with zero old-origin references', () => {
		const robots = renderRobotsTxt('https://play.fortemate.com');
		const sitemap = renderSitemapXml('https://play.fortemate.com', 'https://play.fortemate.com');
		expect(robots).toContain('Sitemap: https://play.fortemate.com/sitemap.xml');
		expect(robots).not.toContain('https://fortemate.com');
		expect(sitemap).toContain('<loc>https://play.fortemate.com/play</loc>');
		expect(sitemap).toContain('<loc>https://play.fortemate.com/rules</loc>');
		expect(sitemap).toContain('<loc>https://play.fortemate.com/licenses</loc>');
		expect(sitemap).not.toContain('https://fortemate.com');
	});

	it('lists only /play in play.fortemate.com sitemap when canonicals point to fortemate.com', () => {
		const sitemap = renderSitemapXml('https://play.fortemate.com', 'https://fortemate.com');
		expect(sitemap).toContain('<loc>https://play.fortemate.com/play</loc>');
		expect(sitemap).not.toContain('/rules');
		expect(sitemap).not.toContain('/licenses');
		expect(sitemap).not.toContain('https://fortemate.com');
	});

	it('omits /rules and /licenses from non-play sitemaps when canonicalOrigin differs', () => {
		const sitemap = renderSitemapXml('https://staging.fortemate.com', 'https://fortemate.com');
		expect(sitemap).toContain('<loc>https://staging.fortemate.com/</loc>');
		expect(sitemap).not.toContain('/rules');
		expect(sitemap).not.toContain('/licenses');
		expect(sitemap).not.toContain('https://fortemate.com');
	});
});

describe('rewriteDefaultHead', () => {
	it('leaves app.html untouched for the default storefront origin', () => {
		const appHtml = readFileSync('src/app.html', 'utf-8');
		expect(rewriteDefaultHead(appHtml, DEFAULT_SITE_ORIGIN)).toBe(appHtml);
	});

	it('rewrites default-head tags to play.fortemate.com with zero references to the old origin', () => {
		const appHtml = readFileSync('src/app.html', 'utf-8');
		const rewritten = rewriteDefaultHead(appHtml, 'https://play.fortemate.com');
		expect(rewritten).not.toContain('https://fortemate.com');
		expect(rewritten).toContain('<title>Dice Chess — Play</title>');
		expect(rewritten).toContain(
			'<meta property="og:url" content="https://play.fortemate.com/play" />',
		);
		expect(rewritten).toContain(
			'<meta property="og:image" content="https://play.fortemate.com/social-preview-1200x630.png" />',
		);
		expect(stripDefaultHead(rewritten)).toBe(stripDefaultHead(appHtml));
	});

	it('rewrites default-head URLs for non-play custom origins', () => {
		const appHtml = readFileSync('src/app.html', 'utf-8');
		const rewritten = rewriteDefaultHead(appHtml, 'http://127.0.0.1:4174');
		expect(rewritten).not.toContain('https://fortemate.com');
		expect(rewritten).toContain('content="http://127.0.0.1:4174/"');
		expect(rewritten).toContain('content="http://127.0.0.1:4174/social-preview-1200x630.png"');
	});
});

describe('build-time env binding', () => {
	it('reads VITE_SITE_ORIGIN and VITE_CANONICAL_ORIGIN', async () => {
		vi.stubEnv('VITE_SITE_ORIGIN', 'https://play.fortemate.com/');
		vi.stubEnv('VITE_CANONICAL_ORIGIN', 'https://fortemate.com/');
		vi.resetModules();
		const seo = await import('./seo');
		expect(seo.SITE_ORIGIN).toBe('https://play.fortemate.com');
		expect(seo.CANONICAL_ORIGIN).toBe('https://fortemate.com');
		expect(seo.IS_PLAY_ORIGIN).toBe(true);
	});
});

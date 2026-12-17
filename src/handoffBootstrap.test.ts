import { describe, expect, it, vi } from 'vitest';
import appHtml from './app.html?raw';

const MARKER = '<!-- handoff-bootstrap';

function extractHandoffSource(html: string): string | undefined {
	const section = html.split(MARKER)[1];
	if (!section) return undefined;
	const open = section.indexOf('<script>');
	const close = section.indexOf('</script>');
	if (open === -1 || close === -1 || close < open) return undefined;
	return section.slice(open + '<script>'.length, close);
}

const source = extractHandoffSource(appHtml);

function runBootstrap(
	hrefParts: { pathname: string; search: string; hash: string },
	referrer = '',
) {
	expect(source).toBeTruthy();
	const replaceState = vi.fn();
	const fakeWindow: {
		location: { pathname: string; search: string; hash: string };
		document: { referrer: string };
		history: { state: unknown; replaceState: typeof replaceState };
		__dcPendingHandoff?: { token: string; referrer: string };
	} = {
		location: { ...hrefParts },
		document: { referrer },
		history: { state: { idx: 1 }, replaceState },
	};
	new Function('window', source as string)(fakeWindow);
	return { fakeWindow, replaceState };
}

describe('handoff bootstrap (inline in app.html)', () => {
	it('is present before boot-watchdog in app.html', () => {
		expect(source).toBeTruthy();
		expect(appHtml.indexOf('<!-- handoff-bootstrap')).toBeLessThan(
			appHtml.indexOf('<!-- boot-watchdog'),
		);
	});

	it('does nothing when no dc-handoff fragment parameter is present', () => {
		const { fakeWindow, replaceState } = runBootstrap({
			pathname: '/play',
			search: '?tab=friend',
			hash: '#section',
		});
		expect(fakeWindow.__dcPendingHandoff).toBeUndefined();
		expect(replaceState).not.toHaveBeenCalled();
	});

	it('captures dc-handoff and strips it synchronously while preserving query and unrelated hash', () => {
		const { fakeWindow, replaceState } = runBootstrap(
			{
				pathname: '/live/game-1',
				search: '?seat=abc&as=white',
				hash: '#board&dc-handoff=v1u.eyJhIjoxfQ&tail=1',
			},
			'https://fortemate.com/',
		);
		expect(fakeWindow.__dcPendingHandoff).toEqual({
			token: 'v1u.eyJhIjoxfQ',
			referrer: 'https://fortemate.com/',
		});
		expect(replaceState).toHaveBeenCalledWith(
			{ idx: 1 },
			'',
			'/live/game-1?seat=abc&as=white#board&tail=1',
		);
	});

	it('strips a bare #dc-handoff fragment cleanly with no trailing hash', () => {
		const { fakeWindow, replaceState } = runBootstrap(
			{
				pathname: '/play',
				search: '',
				hash: '#dc-handoff=v1u.abc',
			},
			'https://fortemate.com/play',
		);
		expect(fakeWindow.__dcPendingHandoff?.token).toBe('v1u.abc');
		expect(replaceState).toHaveBeenCalledWith({ idx: 1 }, '', '/play');
	});

	it('strips duplicate and empty dc-handoff components while keeping only the first token', () => {
		const dup = runBootstrap({
			pathname: '/play',
			search: '',
			hash: '#dc-handoff=&dc-handoff=v1u.FIRST&dc-handoff=v1u.SECOND&section=2',
		});
		expect(dup.fakeWindow.__dcPendingHandoff?.token).toBe('v1u.FIRST');
		expect(dup.replaceState).toHaveBeenCalledWith({ idx: 1 }, '', '/play#section=2');

		const emptyOnly = runBootstrap({
			pathname: '/play',
			search: '',
			hash: '#dc-handoff=',
		});
		expect(emptyOnly.fakeWindow.__dcPendingHandoff).toBeUndefined();
		expect(emptyOnly.replaceState).toHaveBeenCalledWith({ idx: 1 }, '', '/play');
	});
});

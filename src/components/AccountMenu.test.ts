import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, within } from '@testing-library/svelte';

vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));
const auth = vi.hoisted(() => ({
	authStore: {
		status: 'signed-out' as string,
		canSignIn: true,
		nickname: null as string | null,
		initial: '?',
		signIn: vi.fn(),
		signOut: vi.fn().mockResolvedValue(undefined),
	},
}));
vi.mock('#lib/authStore.svelte.js', () => auth);
const theme = vi.hoisted(() => ({
	themeStore: { preference: 'system' as string, setPreference: vi.fn() },
}));
vi.mock('#lib/stores/themeStore.svelte.js', () => theme);

import AccountMenu from './AccountMenu.svelte';

const mount = () => render(AccountMenu);
type View = ReturnType<typeof mount>;
const open = async (view: View, name: string | RegExp = 'Account') => {
	await fireEvent.click(view.getByRole('button', { name }));
	return view.getByRole('dialog', { name: 'Account' });
};

describe('AccountMenu', () => {
	beforeEach(() => {
		auth.authStore.status = 'signed-out';
		auth.authStore.canSignIn = true;
		auth.authStore.nickname = null;
		auth.authStore.signIn.mockReset();
		auth.authStore.signOut.mockReset().mockResolvedValue(undefined);
		theme.themeStore.preference = 'system';
		theme.themeStore.setPreference.mockReset();
	});
	afterEach(() => cleanup());

	it('starts closed, as a button that says what it opens', () => {
		const view = mount();
		const button = view.getByRole('button', { name: 'Account' });
		expect(button.getAttribute('aria-haspopup')).toBe('dialog');
		expect(button.getAttribute('aria-expanded')).toBe('false');
		expect(view.queryByRole('dialog')).toBeNull();
	});

	it('holds My games, Profile and My bots for everyone', async () => {
		const view = mount();
		const dialog = await open(view);
		expect(
			within(dialog)
				.getAllByRole('link')
				.map((link) => [link.textContent?.trim(), link.getAttribute('href')]),
		).toEqual([
			['My games', '/games'],
			['Profile', '/me'],
			['My bots', '/me/bots'],
		]);
	});

	it('tells a guest once what signing in adds, and starts it through the store', async () => {
		const view = mount();
		const dialog = await open(view);
		expect(within(dialog).getByText('Playing as guest')).toBeTruthy();
		expect(within(dialog).getByText(/earn a rating and keep your games/)).toBeTruthy();
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Sign in with Google' }));
		expect(auth.authStore.signIn).toHaveBeenCalledOnce();
		expect(within(dialog).queryByRole('button', { name: 'Sign out' })).toBeNull();
	});

	it.each([
		['the session is still being checked', 'loading', true, /Checking whether/],
		['the server cannot be asked', 'unavailable', true, /not available right now/],
		['accounts are off in this build', 'signed-out', false, /not available right now/],
	])('offers no sign-in button while %s', async (_why, status, canSignIn, says) => {
		auth.authStore.status = status;
		auth.authStore.canSignIn = canSignIn;
		const view = mount();
		const dialog = await open(view);
		expect(within(dialog).queryByRole('button', { name: /Sign in/ })).toBeNull();
		expect(within(dialog).getByText(says)).toBeTruthy();
		// The rest of the menu works for a guest all the same.
		expect(within(dialog).getAllByRole('link')).toHaveLength(3);
	});

	it('names a signed-in visitor and lets them sign out', async () => {
		auth.authStore.status = 'signed-in';
		auth.authStore.nickname = 'RollingDice';
		auth.authStore.initial = 'R';
		const view = mount();
		const button = view.getByRole('button', { name: 'Account: RollingDice' });
		expect(button.textContent?.trim()).toBe('R');
		const dialog = await open(view, 'Account: RollingDice');
		expect(within(dialog).getByText('RollingDice')).toBeTruthy();
		expect(within(dialog).queryByRole('button', { name: /Sign in/ })).toBeNull();
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Sign out' }));
		expect(auth.authStore.signOut).toHaveBeenCalledOnce();
		expect(view.queryByRole('dialog')).toBeNull();
	});

	it('holds the appearance control, with the current choice pressed', async () => {
		theme.themeStore.preference = 'dark';
		const view = mount();
		const dialog = await open(view);
		const group = within(dialog).getByRole('group', { name: 'Appearance' });
		const pressed = within(group)
			.getAllByRole('button')
			.map((b) => [b.textContent?.trim(), b.getAttribute('aria-pressed')]);
		expect(pressed).toEqual([
			['System', 'false'],
			['Light', 'false'],
			['Dark', 'true'],
		]);
		await fireEvent.click(within(group).getByRole('button', { name: 'Light' }));
		expect(theme.themeStore.setPreference).toHaveBeenCalledWith('light');
		// Choosing an appearance is not a reason to close the menu.
		expect(view.getByRole('dialog')).toBeTruthy();
	});

	it('moves focus into the menu when it opens', async () => {
		const view = mount();
		const dialog = await open(view);
		expect(dialog.contains(document.activeElement)).toBe(true);
	});

	it('closes on Escape and gives focus back to the button', async () => {
		const view = mount();
		await open(view);
		await fireEvent.keyDown(document, { key: 'Escape' });
		expect(view.queryByRole('dialog')).toBeNull();
		expect(document.activeElement).toBe(view.getByRole('button', { name: 'Account' }));
	});

	it('closes on a press outside, and when one of its links is followed', async () => {
		const view = mount();
		await open(view);
		await fireEvent.pointerDown(document.body);
		expect(view.queryByRole('dialog')).toBeNull();

		const dialog = await open(view);
		const link = within(dialog).getByRole('link', { name: 'My games' });
		link.addEventListener('click', (event) => event.preventDefault());
		await fireEvent.click(link);
		expect(view.queryByRole('dialog')).toBeNull();
	});

	it('closes on a press on the veil of a phone, which is inside the component', async () => {
		const view = mount();
		await open(view);
		const veil = view.container.querySelector<HTMLElement>('[data-account-veil]')!;
		expect(veil).not.toBeNull();
		await fireEvent.pointerDown(veil);
		expect(view.queryByRole('dialog')).toBeNull();
	});

	it('has a close button of its own, which gives focus back to the account button', async () => {
		const view = mount();
		const dialog = await open(view);
		// Focus went to the first thing to do, not to the close button.
		expect(document.activeElement?.getAttribute('aria-label')).not.toBe('Close');
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
		expect(view.queryByRole('dialog')).toBeNull();
		expect(document.activeElement).toBe(view.getByRole('button', { name: 'Account' }));
	});

	it('closes when its button is pressed again', async () => {
		const view = mount();
		await open(view);
		await fireEvent.click(view.getByRole('button', { name: 'Account' }));
		expect(view.queryByRole('dialog')).toBeNull();
	});
});

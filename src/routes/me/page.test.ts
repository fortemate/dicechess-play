import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, within } from '@testing-library/svelte';
import type { PlayerOpponent } from '#lib/games/gamesApi.js';
import type { LocalGameRecord } from '#lib/localGamesDB.js';

/*
 * The account page (#301). The stores are stand-ins here, plain objects the page reads once;
 * what they load is their own suites' business, and the three panels of a signed-in player
 * (`AccountPanel`, `GuestLinkPanel`, `DeleteAccountPanel`) have suites of their own. This suite
 * pins what the page itself does: which cards a guest and a signed-in player get, the player
 * code, the two records and where they lead, and starting over.
 *
 * Named `page.test.ts`, not `+page.test.ts`: a leading `+` marks a SvelteKit route file.
 */
vi.mock('$app/paths', () => ({
	resolve: (path: string, params?: Record<string, string>) => {
		const filled = params ? path.replace('[nickname]', params.nickname) : path;
		return filled.startsWith('/') ? filled : `/${filled}`;
	},
}));

const state = vi.hoisted(() => {
	const opponents = () => ({
		loaded: true,
		opponents: [] as unknown[],
		error: null as string | null,
		load: vi.fn(),
		reset: vi.fn(),
	});
	return {
		live: { enabled: true },
		auth: {
			status: 'signed-out',
			canSignIn: true,
			guestsLoaded: true,
			guests: [] as string[],
			currentGuestLinked: false,
			account: null as null | { admin?: boolean; ratings: unknown[] },
			nickname: null as string | null,
			initial: 'B',
			loadGuests: vi.fn(),
			notifyGuestIdentityChanged: vi.fn(),
			signIn: vi.fn(),
			signOut: vi.fn(),
		},
		local: { loaded: true, games: [] as unknown[], error: null as string | null, load: vi.fn() },
		guest: opponents(),
		mine: opponents(),
		identity: {
			getGuestId: vi.fn(() => 'guest:018f0000-0000-7000-8000-000000000000'),
			getGuestUuid: () => '018f0000-0000-7000-8000-000000000000',
			setGuestId: vi.fn(() => true),
			resetGuestId: vi.fn(() => 'guest:018f0000-0000-7000-8000-00000000ffff'),
		},
		theme: { preference: 'system', setPreference: vi.fn() },
		toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
	};
});
vi.mock('#lib/live/liveApi.js', () => ({ isLiveEnabled: () => state.live.enabled }));
vi.mock('#lib/authStore.svelte.js', () => ({ authStore: state.auth }));
vi.mock('#lib/stores/localGamesStore.svelte.js', () => ({ localGamesStore: state.local }));
vi.mock('#lib/stores/playerOpponentsStore.svelte.js', () => ({
	playerOpponentsStore: state.guest,
	myOpponentsStore: state.mine,
}));
vi.mock('#lib/ingest/guestIdentity.js', () => state.identity);
vi.mock('#lib/stores/themeStore.svelte.js', () => ({ themeStore: state.theme }));
vi.mock('#lib/toastStore.svelte.js', () => ({ toastStore: state.toast }));

import MePage from './+page.svelte';

const opponent = (name: string, games: number, wins: number, losses: number): PlayerOpponent => ({
	opponent: { kind: 'Bot', name: `north ${name}` },
	team: 'north',
	botName: name,
	games,
	wins,
	draws: games - wins - losses,
	losses,
	lastPlayedAt: '2026-11-27T14:20:00Z',
});
const game = (id: string, bot: string, result: number): LocalGameRecord => ({
	id,
	bot_id: `bot:${bot}`,
	player_color: 'WHITE',
	result,
	start_time: '2026-11-27T11:05:00Z',
	sync_status: 'synced',
	moves_history: [],
});

const mount = () => render(MePage);
type View = ReturnType<typeof mount>;
const card = (view: View, name: string | RegExp) => within(view.getByRole('region', { name }));

describe('Account page (/me)', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		state.live.enabled = true;
		Object.assign(state.auth, {
			status: 'signed-out',
			canSignIn: true,
			account: null,
			nickname: null,
			guests: [],
			currentGuestLinked: false,
		});
		Object.assign(state.local, { loaded: true, games: [], error: null });
		Object.assign(state.guest, { loaded: true, opponents: [], error: null });
		Object.assign(state.mine, { loaded: true, opponents: [], error: null });
		state.theme.preference = 'system';
	});

	afterEach(() => cleanup());

	describe('a guest', () => {
		it('is told so in the one heading, and is offered to sign in without being made to', async () => {
			const view = mount();

			expect(view.container.querySelectorAll('h1')).toHaveLength(1);
			expect(view.getByRole('heading', { level: 1 }).textContent).toContain('Guest account');
			const identity = card(view, 'You are playing as a guest');
			await fireEvent.click(identity.getByRole('button', { name: 'Sign in with Google' }));
			expect(state.auth.signIn).toHaveBeenCalled();
		});

		it('gets no sign-in offer when the build has no way to sign in', () => {
			state.auth.canSignIn = false;
			const view = mount();

			expect(view.queryByRole('button', { name: 'Sign in with Google' })).toBeNull();
			expect(view.getByRole('region', { name: 'Your player code' })).toBeTruthy();
		});

		it('sees the player code and can copy it', async () => {
			const writeText = vi.fn().mockResolvedValue(undefined);
			vi.stubGlobal('navigator', { clipboard: { writeText } });
			const view = mount();
			const code = card(view, 'Your player code');

			expect(code.getByText('guest:018f0000-0000-7000-8000-000000000000')).toBeTruthy();
			await fireEvent.click(code.getByRole('button', { name: 'Copy code' }));
			expect(writeText).toHaveBeenCalledWith('guest:018f0000-0000-7000-8000-000000000000');
			expect(await code.findByRole('button', { name: 'Copied' })).toBeTruthy();
			vi.unstubAllGlobals();
		});

		it('restores a code from another device and reloads the online record under it', async () => {
			const view = mount();
			const code = card(view, 'Your player code');
			const restore = code.getByRole('button', { name: 'Restore' }) as HTMLButtonElement;
			expect(restore.disabled).toBe(true);

			await fireEvent.input(code.getByLabelText('Use a code from another device'), {
				target: { value: 'guest:other' },
			});
			await fireEvent.click(restore);

			expect(state.identity.setGuestId).toHaveBeenCalledWith('guest:other');
			expect(state.guest.reset).toHaveBeenCalled();
			expect(state.guest.load).toHaveBeenCalled();
			expect(state.toast.success).toHaveBeenCalled();
		});

		it('says so when the code is not one, and reloads nothing', async () => {
			state.identity.setGuestId.mockReturnValueOnce(false);
			const view = mount();
			const code = card(view, 'Your player code');

			await fireEvent.input(code.getByLabelText('Use a code from another device'), {
				target: { value: 'nonsense' },
			});
			await fireEvent.click(code.getByRole('button', { name: 'Restore' }));

			expect(state.toast.error).toHaveBeenCalled();
			expect(state.guest.reset).not.toHaveBeenCalled();
		});

		it('starts over only after a second press, with the safe choice focused first', async () => {
			const view = mount();
			const start = card(view, 'Start over as a new guest');

			await fireEvent.click(start.getByRole('button', { name: 'Start over' }));
			expect(state.identity.resetGuestId).not.toHaveBeenCalled();
			expect(document.activeElement).toBe(start.getByRole('button', { name: 'Cancel' }));

			await fireEvent.click(start.getByRole('button', { name: 'Yes, start fresh' }));
			expect(state.identity.resetGuestId).toHaveBeenCalled();
			expect(state.guest.reset).toHaveBeenCalled();
		});

		it('can back out of starting over', async () => {
			const view = mount();
			const start = card(view, 'Start over as a new guest');

			await fireEvent.click(start.getByRole('button', { name: 'Start over' }));
			await fireEvent.click(start.getByRole('button', { name: 'Cancel' }));

			expect(state.identity.resetGuestId).not.toHaveBeenCalled();
			expect(start.getByRole('button', { name: 'Start over' })).toBeTruthy();
		});
	});

	describe('a signed-in player', () => {
		beforeEach(() => {
			Object.assign(state.auth, {
				status: 'signed-in',
				account: { ratings: [] },
				nickname: 'BraveDie',
				guests: ['018f0000-0000-7000-8000-000000000000'],
				currentGuestLinked: true,
			});
		});

		it('is named in the heading and gets the cards of an account instead of the offer', () => {
			const view = mount();

			expect(view.getByRole('heading', { level: 1 }).textContent).toContain('BraveDie');
			expect(view.getByRole('region', { name: 'Signed in with Google' })).toBeTruthy();
			expect(view.getByRole('region', { name: 'Player codes linked to you' })).toBeTruthy();
			expect(view.getByRole('region', { name: 'Delete your account' })).toBeTruthy();
			expect(view.queryByRole('button', { name: 'Sign in with Google' })).toBeNull();
			expect(view.queryByRole('region', { name: 'Start over as a new guest' })).toBeNull();
		});

		it('reads the record of the account, not of this browser', () => {
			state.mine.opponents = [opponent('cedar-4', 18, 11, 7)];
			state.guest.opponents = [opponent('larch-1', 3, 0, 3)];
			const view = mount();
			const online = card(view, 'Your online record');

			expect(online.getByText('north cedar-4')).toBeTruthy();
			expect(online.queryByText('north larch-1')).toBeNull();
			expect(state.mine.load).toHaveBeenCalled();
		});

		it('links to the bots of the account, and to the admin page only for an admin', () => {
			const plain = mount();
			expect(plain.getByRole('link', { name: 'My bots' }).getAttribute('href')).toBe('/me/bots');
			expect(plain.queryByRole('link', { name: 'Administer bots' })).toBeNull();
			cleanup();

			state.auth.account = { admin: true, ratings: [] };
			const admin = mount();
			expect(admin.getByRole('link', { name: 'Administer bots' }).getAttribute('href')).toBe(
				'/me/admin/bots',
			);
		});
	});

	describe('the online record', () => {
		it('shows the record in numbers and the three most played opponents, each leading to its games', () => {
			state.guest.opponents = [
				opponent('spruce-2', 2, 1, 1),
				opponent('cedar-4', 18, 11, 7),
				opponent('larch-1', 12, 5, 6),
				opponent('alder-7', 9, 6, 3),
			];
			const view = mount();
			const online = card(view, 'Your online record');

			expect(online.getByText('41')).toBeTruthy();
			expect(online.getByText('23')).toBeTruthy();
			const rows = online.getAllByRole('link').filter((link) => link.closest('li'));
			expect(rows.map((row) => row.getAttribute('href'))).toEqual([
				'/games?vs=north%2Fcedar-4',
				'/games?vs=north%2Flarch-1',
				'/games?vs=north%2Falder-7',
			]);
			expect(rows[0].textContent).toContain('18 games');
			expect(rows[0].textContent).toContain('11 won · 7 lost · 0 drawn');
			expect(online.getByRole('link', { name: 'All my games' }).getAttribute('href')).toBe(
				'/games?source=lobby',
			);
		});

		it('offers a game to a visitor who has played nobody online', () => {
			const view = mount();
			const online = card(view, 'Your online record');

			expect(online.getByText('You have not played anyone online yet.')).toBeTruthy();
			expect(online.getByRole('link', { name: 'Find a game' }).getAttribute('href')).toBe(
				'/play?tab=table',
			);
		});

		it('says the record is unavailable when the request failed, and never that it is empty', () => {
			Object.assign(state.guest, { loaded: false, error: 'boom' });
			const view = mount();
			const online = card(view, 'Your online record');

			expect(online.getByRole('alert').textContent).toContain('not available right now');
			expect(online.queryByText('You have not played anyone online yet.')).toBeNull();
			expect(online.queryByText('boom')).toBeNull();
		});

		it('says a build without a play server has no online games', () => {
			state.live.enabled = false;
			const view = mount();

			expect(card(view, 'Your online record').getByText(/has none configured/)).toBeTruthy();
		});
	});

	describe('the record of this device', () => {
		it('counts the games saved here and links to them', () => {
			state.local.games = [
				game('a', 'greedy', 1),
				game('b', 'greedy', -1),
				game('c', 'aggressive', 1),
				game('d', 'greedy', 0),
			];
			const view = mount();
			const device = card(view, 'Practice against the computer');

			expect(device.getByText('4')).toBeTruthy();
			expect(device.getByText('50%')).toBeTruthy();
			const rows = device.getAllByRole('link').filter((link) => link.closest('li'));
			expect(rows.map((row) => row.getAttribute('href'))).toEqual([
				'/games?vs=local%3Agreedy',
				'/games?vs=local%3Aaggressive',
			]);
			expect(device.getByRole('link', { name: 'Games on this device' }).getAttribute('href')).toBe(
				'/games?source=device',
			);
		});

		it('offers a first game when nothing is saved here', () => {
			const view = mount();
			const device = card(view, 'Practice against the computer');

			expect(device.getByText('You have not played any games yet.')).toBeTruthy();
			expect(device.getByRole('link', { name: 'Play your first game' }).getAttribute('href')).toBe(
				'/play',
			);
		});

		it('says so when the games of this device cannot be read', () => {
			Object.assign(state.local, { loaded: false, error: 'blocked' });
			const view = mount();

			expect(card(view, 'Practice against the computer').getByRole('alert').textContent).toContain(
				'blocked',
			);
		});
	});

	it('sets the appearance from the page, the same preference as the account menu', async () => {
		const view = mount();
		const look = within(view.getByRole('group', { name: 'Appearance' }));

		expect(look.getByRole('button', { name: 'System' }).getAttribute('aria-pressed')).toBe('true');
		await fireEvent.click(look.getByRole('button', { name: 'Dark' }));
		expect(state.theme.setPreference).toHaveBeenCalledWith('dark');
	});
});

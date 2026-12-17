import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PendingHandoffConflict } from '#lib/handoff/handoffStore.svelte.js';
import GuestHandoffDialog from './GuestHandoffDialog.svelte';

function makeConflict(reason: PendingHandoffConflict['reason']): PendingHandoffConflict {
	return {
		reason,
		payload: {
			v: 1,
			sourceOrigin: 'https://fortemate.com',
			issuedAt: 1_797_500_000_000,
			guestId: 'guest:019c8e2a-7b30-7000-8000-00000000000a',
			localStorage: {},
			localGames: [],
			followIntent: [],
			friendInvite: null,
			totalLocalGames: 4,
			omittedLocalGames: 0,
			omittedPendingGames: 0,
		},
		targetState: {
			guestId: 'guest:019c8e2a-7b30-7000-8000-00000000000b',
			hasPrefs: true,
			localGameCount: 2,
			localGameIds: new Set(['g1', 'g2']),
		},
	};
}

describe('GuestHandoffDialog', () => {
	afterEach(() => {
		cleanup();
	});

	it('renders conflict prompt and dispatches keep, switch, and dismiss decisions', async () => {
		const onresolve = vi.fn();
		const { getByRole, rerender } = render(GuestHandoffDialog, {
			conflict: makeConflict('different-identity'),
			onresolve,
		});

		expect(getByRole('dialog')).toBeTruthy();
		expect(getByRole('heading', { level: 2 }).textContent).toContain('Switch guest profile');
		expect(getByRole('dialog').textContent).toContain('0 local games');

		await fireEvent.click(getByRole('button', { name: /Keep current profile/i }));
		expect(onresolve).toHaveBeenCalledWith('keep-target-merge-games');

		await fireEvent.click(getByRole('button', { name: /Use profile from fortemate\.com/i }));
		expect(onresolve).toHaveBeenCalledWith('use-incoming');

		await rerender({ conflict: makeConflict('unverified-referrer'), onresolve });
		await fireEvent.keyDown(window, { key: 'Escape' });
		expect(onresolve).toHaveBeenCalledWith('dismiss');
	});
});

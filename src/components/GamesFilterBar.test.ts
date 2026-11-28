import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/svelte';
import GamesFilterBar from './GamesFilterBar.svelte';
import type { GamesFilters, OpponentOption } from '#lib/games/gamesFilters.js';

const noFilters: GamesFilters = { vs: null, result: null, source: null };

const options: OpponentOption[] = [
	{ vs: { kind: 'local', algorithm: 'greedy' }, label: 'Greedy' },
	{ vs: { kind: 'bot', team: 'acme', botName: 'alice' }, label: 'acme alice' },
	{ vs: { kind: 'human' }, label: 'Anonymous players' },
];

describe('GamesFilterBar', () => {
	it('reports a source change without touching the other filters', async () => {
		const onChange = vi.fn();
		const { getByRole } = render(GamesFilterBar, { filters: noFilters, options, onChange });

		await fireEvent.click(getByRole('button', { name: 'This device' }));

		expect(onChange).toHaveBeenCalledWith({ vs: null, result: null, source: 'device' });
	});

	it('reports a result change without touching the other filters', async () => {
		const onChange = vi.fn();
		const filters: GamesFilters = { ...noFilters, source: 'lobby' };
		const { getByRole } = render(GamesFilterBar, { filters, options, onChange });

		await fireEvent.click(getByRole('button', { name: 'Won' }));

		expect(onChange).toHaveBeenCalledWith({ vs: null, result: 'win', source: 'lobby' });
	});

	it('selecting a matching opponent from the search box reports its vs filter and clears the input', async () => {
		const onChange = vi.fn();
		const { getByPlaceholderText } = render(GamesFilterBar, {
			filters: noFilters,
			options,
			onChange,
		});

		const input = getByPlaceholderText('Opponent name') as HTMLInputElement;
		await fireEvent.input(input, { target: { value: 'acme alice' } });
		await fireEvent.change(input);

		expect(onChange).toHaveBeenCalledWith({
			...noFilters,
			vs: { kind: 'bot', team: 'acme', botName: 'alice' },
		});
		expect(input.value).toBe('');
	});

	it('does nothing when the search text matches no option', async () => {
		const onChange = vi.fn();
		const { getByPlaceholderText } = render(GamesFilterBar, {
			filters: noFilters,
			options,
			onChange,
		});

		const input = getByPlaceholderText('Opponent name') as HTMLInputElement;
		await fireEvent.input(input, { target: { value: 'nobody' } });
		await fireEvent.change(input);

		expect(onChange).not.toHaveBeenCalled();
	});

	it('shows the selected opponent in place of the search box', () => {
		const filters: GamesFilters = { ...noFilters, vs: { kind: 'human' } };
		const { getByText, queryByPlaceholderText } = render(GamesFilterBar, {
			filters,
			options,
			onChange: vi.fn(),
		});

		expect(getByText('Anonymous players')).toBeTruthy();
		expect(queryByPlaceholderText('Opponent name')).toBeNull();
	});

	it('falls back to a generic label when vs matches no known option', () => {
		const filters: GamesFilters = { ...noFilters, vs: { kind: 'bot', team: 'x', botName: 'y' } };
		const { getByText } = render(GamesFilterBar, { filters, options: [], onChange: vi.fn() });

		expect(getByText('Selected opponent')).toBeTruthy();
	});

	it('clearing the opponent reports vs: null', async () => {
		const onChange = vi.fn();
		const filters: GamesFilters = { ...noFilters, vs: { kind: 'human' } };
		const { getByRole } = render(GamesFilterBar, { filters, options, onChange });

		await fireEvent.click(getByRole('button', { name: 'Clear opponent' }));

		expect(onChange).toHaveBeenCalledWith({ ...noFilters, vs: null });
	});

	it('hides "Reset filters" when nothing is active', () => {
		const { queryByText } = render(GamesFilterBar, {
			filters: noFilters,
			options,
			onChange: vi.fn(),
		});
		expect(queryByText('Reset filters')).toBeNull();
	});

	it('shows "Reset filters" when any filter is active and clears all of them', async () => {
		const onChange = vi.fn();
		const filters: GamesFilters = { ...noFilters, result: 'win' };
		const { getByText } = render(GamesFilterBar, { filters, options, onChange });

		const resetButton = getByText('Reset filters');
		await fireEvent.click(resetButton);

		expect(onChange).toHaveBeenCalledWith({ vs: null, result: null, source: null });
	});

	it('marks the pressed source and result, "All" and "Any result" when nothing is chosen', () => {
		const idle = render(GamesFilterBar, { filters: noFilters, options, onChange: vi.fn() });
		const pressed = (view: typeof idle) =>
			view
				.getAllByRole('button')
				.filter((button) => button.getAttribute('aria-pressed') === 'true')
				.map((button) => button.textContent?.trim());
		expect(pressed(idle)).toEqual(['All', 'Any result']);
		idle.unmount();

		const chosen = render(GamesFilterBar, {
			filters: { vs: null, result: 'loss', source: 'lobby' },
			options,
			onChange: vi.fn(),
		});
		expect(pressed(chosen)).toEqual(['Online', 'Lost']);
	});

	it('choosing "All" or "Any result" clears that filter', async () => {
		const onChange = vi.fn();
		const filters: GamesFilters = { vs: null, result: 'win', source: 'device' };
		const { getByRole } = render(GamesFilterBar, { filters, options, onChange });

		await fireEvent.click(getByRole('button', { name: 'All' }));
		expect(onChange).toHaveBeenLastCalledWith({ vs: null, result: 'win', source: null });

		await fireEvent.click(getByRole('button', { name: 'Any result' }));
		expect(onChange).toHaveBeenLastCalledWith({ vs: null, result: null, source: 'device' });
	});

	it('puts the number of games beside each source only when the page passes exact counts', () => {
		const counted = render(GamesFilterBar, {
			filters: noFilters,
			options,
			counts: { all: 189, online: 61, device: 128 },
			onChange: vi.fn(),
		});
		expect(counted.getByRole('button', { name: 'All 189' })).toBeTruthy();
		expect(counted.getByRole('button', { name: 'Online 61' })).toBeTruthy();
		expect(counted.getByRole('button', { name: 'This device 128' })).toBeTruthy();
		counted.unmount();

		const plain = render(GamesFilterBar, { filters: noFilters, options, onChange: vi.fn() });
		expect(plain.getByRole('button', { name: 'This device' })).toBeTruthy();
	});

	it('names the two groups and the search for assistive technology', () => {
		const view = render(GamesFilterBar, { filters: noFilters, options, onChange: vi.fn() });

		expect(view.getByRole('group', { name: 'Where the game was played' })).toBeTruthy();
		expect(view.getByRole('group', { name: 'Result' })).toBeTruthy();
		expect(view.getByLabelText('Opponent')).toBeTruthy();
	});
});

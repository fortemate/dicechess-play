import { expect, test, type Page } from '@playwright/test';
import { DiceChess } from '@fortemate/dicechess-engine';
import type { PublicGameState, Seat } from '../src/lib/live/liveTypes';

test.use({ isMobile: true, hasTouch: true, deviceScaleFactor: 3, serviceWorkers: 'block' });

async function openGame(page: Page, activeSeat: Seat) {
	const white = activeSeat === 'White';
	const dfen =
		'rnbqkbr1/pppp1ppp/4p3/8/2B5/1Q6/PPPP1PPP/RNB1K1NR ' +
		(white ? 'w KQq - 0 3 PRK' : 'b KQq - 0 3 prk');
	const state: PublicGameState = {
		version: 1,
		dfen,
		activeSeat,
		dicePending: true,
		status: { Active: {} },
		clocks: { white: 603000, black: 619000 },
		rated: true,
		players: {
			white: { kind: 'Human', name: 'RollingDice', rating: 1511 },
			black: { kind: 'Bot', name: 'Example long-named opponent', rating: 1500 },
		},
		legalMoves: DiceChess.getLegalTurnTree(dfen),
	};
	await page.routeWebSocket('**/games/mobile-layout/ws*', (socket) => {
		socket.onMessage((message) => {
			if (typeof message === 'string' && 'SubmitSeed' in JSON.parse(message)) {
				socket.send(JSON.stringify({ Snapshot: { v: 1, state } }));
			}
		});
	});
	await page.goto('/live/mobile-layout?as=white&seat=example');
	await expect(
		page.getByRole('heading', { name: white ? 'Your move' : 'Waiting for opponent…' }),
	).toBeVisible();
}

async function measureGame(page: Page) {
	await expect(page.locator('[data-die] > span')).toHaveCount(3);
	return page.evaluate(() => {
		const board = document.querySelector('cg-board')!.getBoundingClientRect();
		const actions = document.querySelector('button[popovertarget]')!.getBoundingClientRect();
		const dice = Array.from(document.querySelectorAll('[data-die]'), (die) => {
			const label = die.querySelector('span')!;
			const bounds = label.getBoundingClientRect();
			const face = die.firstElementChild!.getBoundingClientRect();
			const x = bounds.x + bounds.width / 2;
			return {
				label: label.textContent!.trim(),
				bottom: bounds.bottom,
				visible:
					die.contains(document.elementFromPoint(x, face.top + 2)) &&
					label.contains(document.elementFromPoint(x, bounds.bottom - 1)),
			};
		});
		return {
			viewport: innerWidth,
			boardArea: document.querySelector('.cg-wrap')!.getBoundingClientRect().width,
			dpr: devicePixelRatio,
			height: innerHeight,
			scroll: scrollY,
			boardX: board.x,
			boardWidth: board.width,
			boardHeight: board.height,
			actionsTop: actions.top,
			actionsBottom: actions.bottom,
			dice,
		};
	});
}

// The first viewport follows the usable proportions in the S25 Ultra portrait capture,
// excluding the Android status and navigation bars. Also exercise a wider display setting.
for (const [width, height] of [
	[384, 748],
	[412, 800],
]) {
	for (const seat of ['White', 'Black'] as const) {
		test(`portrait ${width}x${height}, ${seat} to move`, async ({ page }, info) => {
			await page.setViewportSize({ width, height });
			await openGame(page, seat);
			const view = await measureGame(page);
			expect(view.scroll).toBe(0);
			// The board gets the whole viewport. Chessground draws the largest eight equal, pixel-aligned squares.
			expect(view.boardX).toBeCloseTo(0, 0);
			expect(view.boardArea).toBe(width);
			expect(view.viewport).toBe(width);
			expect(view.boardWidth).toBeCloseTo((Math.floor((width * view.dpr) / 8) * 8) / view.dpr, 1);
			expect(view.boardHeight).toBeCloseTo(view.boardWidth, 0);
			expect(view.dice.map((die) => die.label)).toEqual(['Pawn', 'Rook', 'King']);
			for (const die of view.dice) {
				expect(die.visible).toBe(true);
				expect(die.bottom).toBeLessThan(view.actionsTop);
			}
			expect(view.actionsBottom).toBeLessThanOrEqual(height);
			await info.attach('layout', { body: JSON.stringify(view), contentType: 'application/json' });
			const clocks = page.locator('[aria-label*=" clock:"]');
			await expect(clocks).toHaveCount(2);
			for (const clock of await clocks.all()) await expect(clock).toBeInViewport({ ratio: 1 });
			await expect(page.locator('cg-board .anim, cg-board .fading')).toHaveCount(0);
			await page.screenshot({
				path: info.outputPath('game.png'),
				scale: 'css',
				animations: 'disabled',
			});
			if (seat === 'White') {
				const board = page.locator('cg-board');
				const square = view.boardWidth / 8;
				await board.tap({ position: { x: square / 2, y: 6.5 * square } });
				await board.tap({ position: { x: square / 2, y: 5.5 * square } });
				await expect(page.locator('[data-die="used"]')).toHaveText('Pawn, used');
				const afterMove = await measureGame(page);
				expect(afterMove.scroll).toBe(0);
				expect(
					afterMove.dice.every((die) => die.visible && die.bottom < afterMove.actionsTop),
				).toBe(true);
				await expect(page.locator('cg-board .anim, cg-board .fading')).toHaveCount(0);
				await page.screenshot({
					path: info.outputPath('used-die.png'),
					scale: 'css',
					animations: 'disabled',
				});
			}
			const options = page.getByRole('button', { name: 'More game options' });
			await options.click();
			const sound = page.getByRole('button', { name: 'Sound effects' });
			const pressed = await sound.getAttribute('aria-pressed');
			await sound.click();
			await expect(sound).toHaveAttribute('aria-pressed', pressed === 'true' ? 'false' : 'true');
			await expect(page.getByRole('button', { name: /Offer a draw/ })).toBeVisible();
			await expect(page.getByRole('button', { name: 'Resign', exact: true })).toBeVisible();
			await page.keyboard.press('Escape');
			await expect(sound).toBeHidden();
			await page.getByRole('button', { name: 'Moves', exact: true }).click();
			await page.getByRole('button', { name: 'Close the move list' }).click();
			await expect(page.getByRole('button', { name: 'Moves', exact: true })).toBeFocused();
		});
	}
}

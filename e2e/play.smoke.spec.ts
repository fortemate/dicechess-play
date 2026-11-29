import { test, expect, type Page, type Locator } from '@playwright/test';

// The one thing the site must be able to do: play a move. #185 shipped a build where it could not
// — rolldown miscompiled the Scala.js engine, `DiceChess.applyMove` returned undefined for every
// move, and both stores read that as "illegal move" and snapped the piece back. Every unit test
// passed, because none of them touch the bundle.
//
// So this runs a real turn against the built dist: pick a piece, play a legal move, assert the
// game's move list grew. It is deliberately blind to which colour, opponent or dice the
// game hands out — it hunts for a movable piece instead of assuming one.

/** Console errors that mean the engine itself refused to work — the #185 signature. */
const ENGINE_FAILURE = /Engine rejected|Failed to register opening-book/;

/** Every entry of the move list: a roll or a move. The list grows when the engine takes a move. */
function moveEntries(page: Page): Locator {
	return page.getByRole('region', { name: 'Moves' }).locator('[data-current]');
}

/** A piece's identity on the board: `"white knight"` at chessground's `translate(...)` offset. */
async function piecesOnBoard(page: Page): Promise<string[]> {
	return page.locator('cg-board piece').evaluateAll((nodes) =>
		nodes.map((node) => {
			const el = node as HTMLElement;
			return `${el.className}@${el.style.transform}`;
		}),
	);
}

/**
 * Plays one move, and reports whether the engine accepted it.
 *
 * Select and move have to be one attempt, retried as a unit. Chessground only renders
 * `square.move-dest` once a movable piece is selected, so finding a movable piece means clicking
 * pieces until dests appear — but the bot moves on its own clock, and its re-render drops the
 * selection and leaves the dest squares behind as hidden nodes. Selecting in one step and moving in
 * a later one therefore races the bot: the dest resolves, then never becomes clickable.
 *
 * The turn may also belong to the bot, or the roll may have handed this seat nothing playable (the
 * store then auto-passes) — so a sweep that finds nothing is normal and just retries.
 */
async function tryPlayOneMove(page: Page): Promise<boolean> {
	const entriesBefore = await moveEntries(page).count();

	for (const piece of await page.locator('cg-board piece').all()) {
		// Short per-click bound: against a remote target this sweep is up to 32 round trips, and one
		// unactionable piece must not eat the budget.
		await piece.click({ force: true, timeout: 2_000 }).catch(() => {});

		// `:visible` matters — a stale dest left over from a selection the bot's re-render dropped
		// still matches the class and would hang the click until the test timeout.
		const dest = page.locator('cg-board square.move-dest:visible').first();
		if (!(await dest.isVisible().catch(() => false))) continue;
		if (
			!(await dest.click({ timeout: 2_000 }).then(
				() => true,
				() => false,
			))
		)
			continue;

		// The length of the move list is the honest signal that the engine took it. Watching the piece is not:
		// on a rejected move the store leaves the FEN untouched, so nothing re-renders and
		// chessground keeps the piece on the square it was dropped on — a build that cannot move at
		// all still looks like a successful move until something else forces a render.
		const applied = await expect
			.poll(async () => moveEntries(page).count(), { timeout: 3_000 })
			.toBeGreaterThan(entriesBefore)
			.then(
				() => true,
				() => false,
			);
		if (applied) return true;
	}
	return false;
}

test('the built bundle can play a move', async ({ page }) => {
	const engineFailures: string[] = [];
	page.on('console', (message) => {
		if (message.type() === 'error' && ENGINE_FAILURE.test(message.text())) {
			engineFailures.push(message.text());
		}
	});

	// A game against a starter bot is set up on Play and played at /practice.
	await page.goto('/play');
	await page.getByRole('button', { name: 'Start game' }).first().click();
	await expect(page).toHaveURL(/\/practice$/);
	await expect(page.locator('cg-board')).toBeVisible();

	// The game frame (#255): the game takes the screen over from the site header, and its actions
	// are buttons a visitor can read. Checked here because only the built bundle shows both
	// layouts of one markup; whether each control works is the component suites' business.
	await expect(page.getByRole('heading', { level: 1 })).toContainText('level');
	await expect(page.getByRole('button', { name: 'Leave game' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Resign' })).toBeVisible();
	await expect(page.getByRole('region', { name: 'Moves' })).toBeVisible();

	const before = await piecesOnBoard(page);
	try {
		await expect
			.poll(async () => tryPlayOneMove(page), { timeout: 60_000, intervals: [500] })
			.toBe(true);
	} catch (error) {
		throw new Error(
			`no move was accepted in 60s; engine console errors: ${JSON.stringify(engineFailures)}`,
			{ cause: error },
		);
	}
	expect(await piecesOnBoard(page)).not.toEqual(before);
	expect(engineFailures, 'engine reported failures in the console').toEqual([]);
});

// Play (#257) starts a starter bot game from its own page and hands over to /practice. The
// promise is that this needs no connection, and only the built bundle can keep it: the start
// crosses a route boundary, so the code of the practice page has to be in the browser already.
test('Play starts a starter bot game with the network cut', async ({ page, context }) => {
	await page.goto('/play', { waitUntil: 'networkidle' });
	await expect(page.getByRole('heading', { name: 'Play', exact: true })).toBeVisible();

	await context.setOffline(true);
	try {
		await page.getByRole('radio', { name: /Checkmate-aware/ }).check();
		await page
			.getByRole('region', { name: 'Checkmate-aware' })
			.getByRole('button', { name: 'Start game' })
			.click();
		await expect(page).toHaveURL(/\/practice$/);
		await expect(page.locator('cg-board')).toBeVisible();
		await expect(page.getByRole('heading', { level: 1 })).toContainText('Checkmate-aware');
	} finally {
		await context.setOffline(false);
	}
});

// `/me/bots` is session-gated, so this deploy guard covers its safe unauthenticated states without
// manufacturing a production cookie. This catches broken route chunks and proves neither a guest
// nor an auth-disabled build fires an owner API call; the authenticated list has a deterministic
// route test for its exact credentialed wire.
test('the built bundle opens My bots safely without owner authentication', async ({ page }) => {
	const errors: string[] = [];
	const ownerRequests: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	page.on('request', (request) => {
		if (
			request.resourceType() === 'fetch' &&
			new URL(request.url()).pathname.startsWith('/me/bots')
		)
			ownerRequests.push(request.url());
	});

	await page.goto('/me/bots');
	await expect(page.getByRole('heading', { name: 'My bots' })).toBeVisible();
	await expect(
		page.getByText(/Sign in to claim and manage your own bots.|Bot management is unavailable/),
	).toBeVisible();

	expect(errors).toEqual([]);
	expect(ownerRequests).toEqual([]);
});

test('the built bundle serves the open-source licenses page on desktop', async ({ page }) => {
	await page.goto('/licenses');
	await expect(page.getByRole('heading', { name: 'Open Source Licenses', level: 1 })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Chessground', level: 2 })).toBeVisible();
	await expect(page.getByText('@lichess-org/chessground 10.1.1')).toBeVisible();
	await expect(
		page.getByRole('heading', { name: 'Dice Chess Play Client', level: 2 }),
	).toBeVisible();
	await expect(
		page.locator('a[href="https://github.com/fortemate/dicechess-play"]').first(),
	).toBeVisible();
});

test('open-source license disclosures are reachable on mobile viewport', async ({ page }) => {
	await page.setViewportSize({ width: 375, height: 667 });
	await page.goto('/me');
	await expect(page.getByRole('heading', { name: 'Guest account', level: 1 })).toBeVisible();

	// The account page no longer repeats the links of the site footer (#301). The footer is on
	// every page of the site, above the bottom bar of a phone, and it is what must stay reachable.
	const licenseLink = page
		.getByRole('contentinfo')
		.getByRole('link', { name: 'Open source licenses', exact: true });
	await expect(licenseLink).toBeVisible();
	await licenseLink.click();

	await expect(page).toHaveURL(/\/licenses$/);
	await expect(page.getByRole('heading', { name: 'Open Source Licenses', level: 1 })).toBeVisible();
	await expect(page.getByText('GPL-3.0-or-later', { exact: true })).toBeVisible();
	await expect(page.getByText('AGPL-3.0-only').first()).toBeVisible();
});

// The old addresses (#265) are in bookmarks and search results. Only the built bundle shows
// that each of them still opens the place that took over its job, by a direct visit.
for (const [from, to, heading] of [
	['/lobby', /\/arena\/live$/, 'Arena'],
	['/table', /\/arena$/, 'Arena'],
	['/bots', /\/play$/, 'Play'],
	['/live', /\/play\?tab=friend$/, 'Play'],
	['/practice', /\/play$/, 'Play'],
] as const) {
	test(`the old address ${from} lands on its new place`, async ({ page }) => {
		await page.goto(from);
		await expect(page).toHaveURL(to);
		await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
		// The heading of Play is the same on every tab: the tab itself says where one landed.
		if (from === '/live') {
			await expect(
				page
					.getByRole('navigation', { name: 'Ways to play' })
					.getByRole('link', { name: 'A friend, by link' }),
			).toHaveAttribute('aria-current', 'page');
		}
	});
}

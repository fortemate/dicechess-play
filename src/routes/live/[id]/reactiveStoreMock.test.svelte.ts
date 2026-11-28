/*
 * Test scaffolding for `page.test.ts` (#276): a store mock whose fields the rendered page observes,
 * so a test can deliver the server's answer AFTER an interaction instead of setting it up front.
 * The plain mock copies values once and nothing the page reads changes afterwards.
 *
 * Named `*.test.svelte.ts` so it reads as scaffolding; vitest collects only `*.test.ts`, and the
 * `.svelte.ts` ending is what lets it use `$state`.
 */
export function reactiveStoreMock(initial: Record<string, unknown>): Record<string, unknown> {
	const store = $state(initial);
	return store;
}

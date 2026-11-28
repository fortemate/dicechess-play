/**
 * The finished games of Arena as the page holds them (#305): the games on screen, how many the
 * server has for the current filters, and what is in flight.
 *
 * `load(filters)` starts the listing again from its first page; `more()` adds the next one.
 * Each `load` supersedes whatever was in flight: an answer to an earlier set of filters is
 * dropped, so a slow first request can never overwrite the list a visitor has since narrowed.
 *
 * It does not poll. A finished game does not change, and a list that reorders itself under the
 * reader is worse than one a visit old. A new visit, or a change of filter, reads it again.
 *
 * One instance per page.
 */
import {
	listFinishedGames,
	mergePage,
	type FinishedFilters,
	type FinishedGame,
} from './finishedGames';

export class FinishedGamesFeed {
	games = $state<FinishedGame[]>([]);
	/** How many games the filters keep on the server. */
	total = $state(0);
	/** How many days back the listing reaches; null until the server has said. */
	windowDays = $state<number | null>(null);
	/** The first page of the current filters has arrived. */
	loaded = $state(false);
	/** A request is in flight. */
	loading = $state(false);
	/** The last request failed. The games already on screen stay. */
	unavailable = $state(false);

	#filters: FinishedFilters | null = null;
	/** How many games the server has been asked for so far: the offset of the next page. It is
	 * counted in requests, not in rows on screen, because a repeated game is shown once. It is
	 * state, not a plain field: `hasMore` reads it, and the page must see the listing end even
	 * when nothing else changes (an empty page, or one that only repeats games). */
	#asked = $state(0);
	#request = 0;

	/** Whether the server has games beyond the ones asked for. */
	get hasMore(): boolean {
		return this.loaded && this.#asked < this.total;
	}

	/** Read the listing from its first page for these filters. */
	async load(filters: FinishedFilters): Promise<void> {
		this.#filters = { ...filters };
		this.#asked = 0;
		this.loaded = false;
		await this.#read(true);
	}

	/** Add the next page of the current filters. */
	async more(): Promise<void> {
		if (!this.#filters || this.loading || !this.hasMore) return;
		await this.#read(false);
	}

	async #read(first: boolean): Promise<void> {
		const filters = this.#filters;
		if (!filters) return;
		const request = ++this.#request;
		this.loading = true;
		try {
			const answer = await listFinishedGames(filters, this.#asked);
			if (request !== this.#request) return;
			this.games = first ? answer.games : mergePage(this.games, answer.games);
			this.total = answer.total;
			this.windowDays = answer.windowDays;
			// An empty page ends the walk even when the total says otherwise: the window moved.
			this.#asked = answer.games.length === 0 ? answer.total : this.#asked + answer.games.length;
			this.loaded = true;
			this.unavailable = false;
		} catch {
			if (request !== this.#request) return;
			this.unavailable = true;
		} finally {
			if (request === this.#request) this.loading = false;
		}
	}
}

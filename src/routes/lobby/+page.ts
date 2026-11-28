// An old address (#265): it opens the place that took over its job. See `lib/shell/redirects`.
import { redirect } from '@sveltejs/kit';
import { landingOf } from '#lib/shell/redirects.js';

export function load() {
	redirect(308, landingOf('/lobby'));
}

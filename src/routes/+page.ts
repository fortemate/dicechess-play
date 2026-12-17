// On the dedicated play host (`play.fortemate.com`), `/` lands straight on `/play` (#296, #297).
import { redirect } from '@sveltejs/kit';
import { IS_PLAY_ORIGIN } from '#lib/rules/seo.js';

export function load() {
	if (IS_PLAY_ORIGIN) {
		redirect(308, '/play');
	}
}

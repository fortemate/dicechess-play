/**
 * Build-time configuration for cross-origin guest hand-off (#298, #299).
 */
import {
	DEFAULT_PLAY_ORIGIN,
	DEFAULT_SITE_ORIGIN,
	IS_PLAY_ORIGIN,
	SITE_ORIGIN,
	normalizeSiteOrigin,
} from '#lib/rules/seo.js';

export function parseOriginList(
	raw: string | undefined,
	fallback: readonly string[],
): readonly string[] {
	const trimmed = raw?.trim();
	if (!trimmed) return fallback;
	const origins: string[] = [];
	for (const part of trimmed.split(',')) {
		const entry = part.trim();
		if (!entry) continue;
		const normalized = normalizeSiteOrigin(entry);
		if (!origins.includes(normalized)) origins.push(normalized);
	}
	return origins.length > 0 ? origins : fallback;
}

/** True when `origin` parses as an HTTP(S) URL whose normalized origin is in `allowed`. */
export function isAllowedHandoffSource(
	origin: string | null | undefined,
	allowed: readonly string[],
): boolean {
	if (!origin) return false;
	try {
		const parsed = new URL(origin);
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
		return allowed.includes(parsed.origin);
	} catch {
		return false;
	}
}

const rawTarget = import.meta.env.VITE_HANDOFF_TARGET_ORIGIN as string | undefined;
const defaultTarget =
	!IS_PLAY_ORIGIN && SITE_ORIGIN === DEFAULT_SITE_ORIGIN ? DEFAULT_PLAY_ORIGIN : null;

export const HANDOFF_TARGET_ORIGIN: string | null = rawTarget?.trim()
	? normalizeSiteOrigin(rawTarget)
	: defaultTarget;

export const HANDOFF_SOURCE_ORIGINS: readonly string[] = parseOriginList(
	import.meta.env.VITE_HANDOFF_SOURCE_ORIGIN as string | undefined,
	IS_PLAY_ORIGIN ? [DEFAULT_SITE_ORIGIN] : [],
);

export const HANDOFF_AUTO: boolean =
	(import.meta.env.VITE_HANDOFF_AUTO as string | undefined)?.trim() === 'true';

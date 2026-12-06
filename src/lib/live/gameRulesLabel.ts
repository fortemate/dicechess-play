// The live board and public replay render the same server-selected preset label, including the
// Scharnagl number when the server records the Chess960 opening position.
import { m } from '#lib/paraglide/messages.js';
import type { GameRules } from './liveTypes';

export function gameRulesLabel(rules?: GameRules): string | undefined {
	if (!rules) return undefined;
	const number = rules.scharnaglNumber;
	switch (rules.presetId) {
		case 'dice-chess':
			return undefined;
		case 'dice-chess-960':
			return typeof number === 'number'
				? m.game_variant_chess960_start({ number })
				: m.game_variant_chess960();
		case 'opening-pawn':
			return m.game_variant_opening_pawn();
		case 'opening-pawn-960':
			return typeof number === 'number'
				? m.game_variant_opening_pawn_chess960_start({ number })
				: m.game_variant_opening_pawn_chess960();
	}
}

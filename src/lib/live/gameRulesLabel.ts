// Live games and replays share the preset label, including the recorded Chess960 position number.
import { m } from '#lib/paraglide/messages.js';
import type { GameRulesInputWire } from '../ingest/types';
import type { GameRules } from './liveTypes';

type RecordedPreset =
	| Pick<GameRules, 'presetId' | 'scharnaglNumber'>
	| Pick<GameRulesInputWire, 'preset_id' | 'scharnagl_number'>;

export function gameRulesLabel(rules?: RecordedPreset): string | undefined {
	if (!rules) return undefined;
	const preset = 'presetId' in rules ? rules.presetId : rules.preset_id;
	const number = 'presetId' in rules ? rules.scharnaglNumber : rules.scharnagl_number;
	switch (preset) {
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

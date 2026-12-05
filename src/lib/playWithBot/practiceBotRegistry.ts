/**
 * Creates the practice bot registry once per engine instance, in the main thread and in
 * the move worker. The engine handle stays with its instance and is never posted to the worker.
 */
import type { BotRegistry, DiceChessApi } from '@fortemate/dicechess-engine';
import { logger } from '../utils/logger';
import openingBook from './opening_book.json';

type RegistryEngine = Pick<DiceChessApi, 'withOpeningBookBot' | 'builtInBotRegistry'>;

const registries = new WeakMap<RegistryEngine, BotRegistry>();

export function getPracticeBotRegistry(engine: RegistryEngine): BotRegistry {
	const existing = registries.get(engine);
	if (existing) return existing;

	let registry: BotRegistry | undefined;
	try {
		const tsv = Object.entries(openingBook)
			.map(([position, moves]) => `${position}\t${moves}`)
			.join('\n');
		registry = engine.withOpeningBookBot(tsv, 'aggressive', 'aggressive-book', 'Aggressive + Book');
		if (!registry) logger.error("Failed to register opening-book bot 'aggressive-book'");
	} catch (error) {
		logger.error('Failed to register opening-book bot', error as Error);
	}

	registry ??= engine.builtInBotRegistry();
	registries.set(engine, registry);
	return registry;
}

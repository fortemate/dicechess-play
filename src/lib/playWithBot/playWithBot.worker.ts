// src/lib/playWithBot/playWithBot.worker.ts

import { DiceChess } from '@fortemate/dicechess-engine';
import type { BotMove } from './playWithBotBot';
import { getPracticeBotRegistry } from './practiceBotRegistry';

type ClockOptions = { remainingMs: number; incrementMs: number };

export type WorkerRequest = {
	type: 'getBestMove';
	payload: {
		dfen: string;
		options: { algorithm: string; clock?: ClockOptions; timeBudgetMs?: number };
	};
};

export type WorkerResponse = {
	type: 'getBestMove';
	payload: { moves: BotMove[] };
};

export type WorkerError = {
	type: 'error';
	payload: { message: string };
};

// Web Worker entry point
self.onmessage = (event: MessageEvent<WorkerRequest>) => {
	try {
		if (event.data.type === 'getBestMove') {
			const { dfen, options } = event.data.payload;
			const result = DiceChess.getBestMove(dfen, options, getPracticeBotRegistry(DiceChess));
			const response: WorkerResponse = {
				type: 'getBestMove',
				payload: { moves: result?.moves || [] },
			};
			self.postMessage(response);
		}
	} catch (error) {
		const errorResponse: WorkerError = {
			type: 'error',
			payload: { message: (error as Error).message },
		};
		self.postMessage(errorResponse);
	}
};

// Helper to safely access localStorage
function getStoredValue(key: string): string | null {
	try {
		return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
	} catch {
		return null;
	}
}

function setStoredValue(key: string, value: string): void {
	try {
		if (typeof localStorage !== 'undefined') {
			localStorage.setItem(key, value);
		}
	} catch {
		// localStorage might be unavailable in some contexts
	}
}

export interface BotStats {
	wins: number;
	losses: number;
	draws: number;
}

function isValidStatEntry(value: unknown): value is BotStats {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
	const entry = value as Record<string, unknown>;
	return (
		typeof entry.wins === 'number' &&
		Number.isFinite(entry.wins) &&
		entry.wins >= 0 &&
		typeof entry.losses === 'number' &&
		Number.isFinite(entry.losses) &&
		entry.losses >= 0 &&
		typeof entry.draws === 'number' &&
		Number.isFinite(entry.draws) &&
		entry.draws >= 0
	);
}

function parseStoredBotStats(raw: string | null): Record<string, BotStats> {
	if (!raw) return {};
	try {
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
		const clean: Record<string, BotStats> = {};
		for (const [algo, entry] of Object.entries(parsed)) {
			if (isValidStatEntry(entry)) {
				clean[algo] = { wins: entry.wins, losses: entry.losses, draws: entry.draws };
			}
		}
		return clean;
	} catch {
		return {};
	}
}

class BotStatsStore {
	stats = $state<Record<string, BotStats>>({});

	constructor() {
		this.reload();
	}

	reload() {
		this.stats = parseStoredBotStats(getStoredValue('botStats'));
	}

	recordResult(algorithm: string, result: 'win' | 'loss' | 'draw') {
		if (!this.stats[algorithm]) {
			this.stats[algorithm] = { wins: 0, losses: 0, draws: 0 };
		}

		if (result === 'win') {
			this.stats[algorithm].wins += 1;
		} else if (result === 'loss') {
			this.stats[algorithm].losses += 1;
		} else {
			this.stats[algorithm].draws += 1;
		}

		setStoredValue('botStats', JSON.stringify(this.stats));
	}

	getStats(algorithm: string): BotStats {
		return this.stats[algorithm] || { wins: 0, losses: 0, draws: 0 };
	}
}

export const botStatsStore = new BotStatsStore();

/**
 * Keeps a list of this app's open storage transactions, so the diagnostics log can say
 * what a read that never answers is waiting behind (which stores, for how long).
 */
import type Dexie from 'dexie';

interface Open {
	mode: string;
	stores: string[];
	at: number;
}

const open = new Set<Open>();
export function watchTransactions(db: Dexie): void {
	db.use({
		stack: 'dbcore',
		name: 'txWatch',
		create(down) {
			return {
				...down,
				transaction(stores, mode, options) {
					const tx = down.transaction(stores, mode, options) as unknown;
					const t = tx as Partial<EventTarget>;
					if (typeof t.addEventListener === 'function') {
						const entry: Open = {
							mode,
							stores: [...stores],
							at: performance.now()
						};
						open.add(entry);
						const done = () => open.delete(entry);
						t.addEventListener('complete', done);
						t.addEventListener('abort', done);
						t.addEventListener('error', done);
					}
					return tx as ReturnType<typeof down.transaction>;
				}
			};
		}
	});
}

/** The transactions open for longer than `minMs`, for the log ('' when none). */
export function openTransactions(minMs = 500): string {
	const now = performance.now();
	return [...open]
		.filter((o) => now - o.at >= minMs)
		.map((o) => `${o.mode} ${o.stores.join('+')} ${Math.round(now - o.at)} ms`)
		.join('; ');
}

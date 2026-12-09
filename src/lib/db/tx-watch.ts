/**
 * Keeps a list of this app's open storage transactions, so the diagnostics log can say
 * what a read that never answers is waiting behind: which stores, for how long, and
 * whether the transaction is still waiting to start or already working. Also counts the
 * copies of the app open on this device: they share the storage and can block each other.
 */
import type Dexie from 'dexie';

interface Open {
	mode: string;
	stores: string[];
	at: number;
	/** When its first request answered: until then, it waits for the storage. */
	started: number | null;
	raw: boolean;
}

const open = new Set<Open>();
const entries = new WeakMap<object, Open>();

/** Tracks a transaction until it completes; returns its entry. */
export function track(tx: IDBTransaction, raw = false): Open {
	const entry: Open = {
		mode: tx.mode,
		stores: [...tx.objectStoreNames],
		at: performance.now(),
		started: null,
		raw
	};
	open.add(entry);
	entries.set(tx, entry);
	const done = () => open.delete(entry);
	tx.addEventListener('complete', done);
	tx.addEventListener('abort', done);
	tx.addEventListener('error', done);
	return entry;
}

/** Marks a transaction as working once one of its requests has answered. */
export function answered(tx: object | undefined): void {
	const e = tx && entries.get(tx);
	if (e && e.started === null) e.started = performance.now();
}

const TABLE_CALLS = ['get', 'getMany', 'query', 'openCursor', 'count', 'mutate'] as const;

export function watchTransactions(db: Dexie): void {
	db.use({
		stack: 'dbcore',
		name: 'txWatch',
		create(down) {
			return {
				...down,
				transaction(stores, mode, options) {
					const tx = down.transaction(stores, mode, options) as unknown;
					if (typeof (tx as Partial<EventTarget>).addEventListener === 'function')
						track(tx as IDBTransaction);
					return tx as ReturnType<typeof down.transaction>;
				},
				table(name) {
					const t = down.table(name);
					const wrapped = { ...t };
					for (const call of TABLE_CALLS) {
						const fn = t[call] as (req: { trans: object }) => Promise<unknown>;
						(wrapped as Record<string, unknown>)[call] = (req: { trans: object }) =>
							fn.call(t, req).then((r) => {
								answered(req.trans);
								return r;
							});
					}
					return wrapped;
				}
			};
		}
	});
}

/** The transactions open for longer than `minMs`, for the log ('' when none). */
export function openTransactions(minMs = 500): string {
	const now = performance.now();
	const list = [...open]
		.filter((o) => now - o.at >= minMs)
		.map((o) => {
			const age = Math.round(now - o.at);
			const state =
				o.started === null
					? 'waiting to start'
					: `started after ${Math.round(o.started - o.at)} ms`;
			return `${o.raw ? 'direct ' : ''}${o.mode} ${o.stores.join('+')} ${age} ms, ${state}`;
		});
	// Many reads queue behind one write: show the oldest few and count the rest.
	const shown = list.slice(0, 6);
	if (list.length > shown.length) shown.push(`and ${list.length - shown.length} more`);
	const copies = appCopies();
	return [...shown, ...(copies > 1 ? [`${copies} copies of the app open`] : [])].join('; ');
}

// ---- copies of the app open on this device ----

const LOCK_PREFIX = 'bookshelf-open-';
let copiesSeen = 1;

/** Holds a lock for as long as this copy is open, and counts the others' every few seconds. */
export function countAppCopies(): void {
	const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
	if (!locks) return;
	const name = LOCK_PREFIX + crypto.randomUUID();
	void locks.request(name, () => new Promise<void>(() => {}));
	const count = () =>
		locks
			.query()
			.then((s) => {
				copiesSeen = (s.held ?? []).filter((l) => l.name?.startsWith(LOCK_PREFIX)).length || 1;
			})
			.catch(() => {});
	void count();
	setInterval(count, 5000);
}

export function appCopies(): number {
	return copiesSeen;
}

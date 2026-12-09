import { openTransactions } from './tx-watch.js';
import { liveQuery } from 'dexie';
import { diag } from '#lib/diagnostics.js';

/**
 * Reactive Dexie query. Must be called during component initialisation.
 *
 * liveQuery runs `query` asynchronously, so Svelte cannot track `$state` read
 * inside it. To re-subscribe when reactive inputs change, read them
 * synchronously in `deps`; `$effect` tracks `deps` and re-runs on change:
 *
 *   const results = live(() => searchBooks(q), [], () => q);
 *
 * Without `deps` the query only re-runs on Dexie data changes.
 */
export function live<T>(
	query: () => Promise<T>,
	initial: T,
	deps?: () => unknown,
	/** Named: a slow first answer (over 1 s), or none after 3 s, goes to the diagnostics log. */
	name?: string,
	/** Another way to read the same once (e.g. raw IndexedDB), raced with the others. */
	also?: () => Promise<T>
): { readonly value: T; readonly error: unknown } {
	let value = $state.raw(initial);
	let error = $state.raw<unknown>(null);
	$effect(() => {
		deps?.();
		const started = performance.now();
		let answered = false;
		const slow = name
			? setTimeout(() => {
					if (!answered)
						diag(`live ${name}: no answer after 3 s (open: ${openTransactions() || 'none'})`);
				}, 3000)
			: undefined;
		// Also read once directly: on some phones the live query's first answer came seconds
		// late, so the page showed nothing meanwhile. Whichever answers first is shown; after
		// that the live query keeps it up to date.
		let live = false;
		let cancelled = false;
		for (const read of also ? [query, also] : [query])
			read().then(
				(v) => {
					if (live || cancelled) return;
					value = v;
					error = null;
				},
				() => {} // the live query reports errors
			);
		const sub = liveQuery(query).subscribe({
			next: (v) => {
				live = true;
				if (!answered) {
					answered = true;
					clearTimeout(slow);
					const ms = Math.round(performance.now() - started);
					if (name && ms > 1000) diag(`live ${name}: first answer after ${ms} ms`);
				}
				value = v;
				error = null;
			},
			error: (e) => {
				console.error('liveQuery failed', e);
				// Shown by pages instead of an endless "loading".
				error = e ?? new Error('unknown error');
			}
		});
		return () => {
			cancelled = true;
			clearTimeout(slow);
			sub.unsubscribe();
		};
	});
	return {
		get value() {
			return value;
		},
		get error() {
			return error;
		}
	};
}

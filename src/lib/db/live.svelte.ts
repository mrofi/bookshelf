import { liveQuery } from 'dexie';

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
	deps?: () => unknown
): { readonly value: T; readonly error: unknown } {
	let value = $state.raw(initial);
	let error = $state.raw<unknown>(null);
	$effect(() => {
		deps?.();
		const sub = liveQuery(query).subscribe({
			next: (v) => {
				value = v;
				error = null;
			},
			error: (e) => {
				console.error('liveQuery failed', e);
				// Shown by pages instead of an endless "loading".
				error = e ?? new Error('unknown error');
			}
		});
		return () => sub.unsubscribe();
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

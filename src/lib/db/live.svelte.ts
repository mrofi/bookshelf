import { liveQuery } from 'dexie';

/** Reactive Dexie query. Must be called during component initialisation. */
export function live<T>(query: () => Promise<T>, initial: T): { readonly value: T } {
	let value = $state(initial) as T;
	$effect(() => {
		const sub = liveQuery(query).subscribe({
			next: (v) => {
				value = v;
			},
			error: (e) => console.error('liveQuery failed', e)
		});
		return () => sub.unsubscribe();
	});
	return {
		get value() {
			return value;
		}
	};
}

import Dexie from 'dexie';
import { answered, track } from './tx-watch.js';

/**
 * Reads one row with the browser's own IndexedDB API, bypassing Dexie (and its promise
 * scheduling). Used by the book page next to its Dexie reads: on an Android phone those
 * waited until a running lookup finished, and this shows whether IndexedDB itself was
 * blocked or only Dexie's callbacks were.
 */
let conn: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
	conn ??= new Promise<IDBDatabase>((resolve, reject) => {
		const req = indexedDB.open('bookshelf'); // no version: never upgrades, Dexie owns the schema
		req.onsuccess = () => {
			const d = req.result;
			// Step aside when Dexie needs to upgrade.
			d.onversionchange = () => {
				d.close();
				conn = null;
			};
			resolve(d);
		};
		req.onerror = () => {
			conn = null;
			reject(req.error);
		};
	});
	return conn;
}

export async function rawGet<T>(store: string, key: string): Promise<T | undefined> {
	const d = await open();
	return new Promise<T | undefined>((resolve, reject) => {
		const tx = d.transaction(store, 'readonly');
		track(tx, true);
		const req = tx.objectStore(store).get(key);
		req.onsuccess = () => {
			answered(tx);
			resolve(req.result as T | undefined);
		};
		req.onerror = () => reject(req.error);
	});
}

/** Every row of a store, with IndexedDB's own API (see rawGet). */
export async function rawGetAll<T>(store: string): Promise<T[]> {
	const d = await open();
	return new Promise<T[]>((resolve, reject) => {
		const tx = d.transaction(store, 'readonly');
		track(tx, true);
		const req = tx.objectStore(store).getAll();
		req.onsuccess = () => {
			answered(tx);
			resolve(req.result as T[]);
		};
		req.onerror = () => reject(req.error);
	});
}

/** For the diagnostics log: is code running inside a Dexie transaction zone right now? */
export function currentTransactionInfo(): string {
	const tx = Dexie.currentTransaction;
	return tx ? `in ${tx.mode} transaction on ${[...tx.storeNames].join('+')}` : 'no transaction';
}

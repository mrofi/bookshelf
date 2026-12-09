import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { db } from './schema.js';
import { openTransactions } from './tx-watch.js';

describe('open transactions', () => {
	it('lists a long transaction while it is open, and forgets it after', async () => {
		let seen = '';
		await db.transaction('rw', db.books, async () => {
			await db.books.count();
			seen = openTransactions(0);
		});
		expect(seen).toMatch(/^readwrite books \d+ ms, started after \d+ ms$/);
		await new Promise((r) => setTimeout(r, 0));
		expect(openTransactions(0)).toBe('');
	});

	it('says when a transaction is still waiting behind another', async () => {
		let release = () => {};
		const held = new Promise<void>((r) => (release = r));
		// A write that keeps the books busy (a request at a time keeps it open).
		const writing = db.transaction('rw', db.books, async () => {
			let done = false;
			void held.then(() => (done = true));
			while (!done) await db.books.count();
		});
		await new Promise((r) => setTimeout(r, 20));
		const reading = db.transaction('r', db.books, () => db.books.count());
		await new Promise((r) => setTimeout(r, 20));
		expect(openTransactions(0)).toMatch(/readonly books \d+ ms, waiting to start/);
		release();
		await Promise.all([writing, reading]);
	});
});

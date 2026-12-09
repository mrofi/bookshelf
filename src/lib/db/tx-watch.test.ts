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
		expect(seen).toMatch(/^readwrite books \d+ ms$/);
		await new Promise((r) => setTimeout(r, 0));
		expect(openTransactions(0)).toBe('');
	});
});

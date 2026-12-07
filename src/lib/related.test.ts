import { describe, expect, it } from 'vitest';
import { newBook } from '#lib/db/books.js';
import type { Book } from '#lib/db/schema.js';
import { findRelated, topicsOf } from './related.js';

const book = (p: Partial<Book>) => newBook(p);

describe('topicsOf', () => {
	it('splits compound subjects and drops generic and machine ones', () => {
		const t = topicsOf({
			subjects: [
				'SELF-HELP / Personal Growth / General.',
				'Habit',
				'Fiction',
				'nyt:combined-print=2018-11-04',
				'New York Times bestseller'
			],
			categories: ['habit']
		});
		expect([...t.values()]).toEqual(['SELF-HELP', 'Personal Growth', 'Habit']);
	});
});

describe('findRelated', () => {
	const en = book({
		title: 'Atomic Habits',
		isbn13: '9780735211292',
		workKey: 'OL17930368W',
		subjects: ['Habit', 'Behavior modification', 'Personal Growth']
	});

	it('finds another edition or translation of the same work first', () => {
		const id = book({ title: 'Atomic Habits', isbn13: '9786020633176', workKey: 'OL17930368W' });
		const topic = book({
			title: 'The Power of Habit',
			subjects: ['Habit', 'Behavior modification']
		});
		const r = findRelated(en, [topic, id, en]);
		expect(r.map((x) => [x.book.id, x.kind])).toEqual([
			[id.id, 'same'],
			[topic.id, 'topic']
		]);
		expect(r[1].topics).toEqual(['Habit', 'Behavior modification']);
	});

	it('finds a translation by its original title', () => {
		const tr = book({ title: 'Kebiasaan Atomik', originalTitle: 'Atomic habits' });
		expect(findRelated(tr, [en]).map((x) => x.kind)).toEqual(['translation']);
		expect(findRelated(en, [tr]).map((x) => x.kind)).toEqual(['translation']);
	});

	it('needs two shared topics, and ignores generic ones', () => {
		const one = book({ title: 'X', subjects: ['Habit', 'Fiction', 'General'] });
		expect(findRelated(en, [one])).toEqual([]);
	});

	it('leaves same-ISBN copies, deleted books and itself out', () => {
		const copy = book({ ...en, id: 'copy' });
		const gone = book({ title: 'Atomic Habits', workKey: 'OL17930368W', deletedAt: 1 });
		expect(findRelated(en, [en, copy, gone])).toEqual([]);
	});

	it('copes with books restored from older backups (no work fields)', () => {
		const old = { ...book({ title: 'Old' }) } as Partial<Book>;
		delete old.subjects;
		delete old.originalTitle;
		expect(findRelated(en, [old as Book])).toEqual([]);
	});

	it('matches on topics found by the AI too', () => {
		const a = book({ title: 'Kebiasaan', aiTopics: ['habits', 'self improvement'] });
		const b = book({ title: 'Other', aiTopics: ['habits', 'self improvement', 'psychology'] });
		expect(findRelated(a, [b]).map((x) => [x.kind, x.topics])).toEqual([
			['topic', ['habits', 'self improvement']]
		]);
	});
});

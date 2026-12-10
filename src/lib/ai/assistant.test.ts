import { describe, expect, it } from 'vitest';
import type { Book, Label, LabelValue } from '#lib/db/schema.js';
import { newBook } from '#lib/db/books.js';
import {
	applyChanges,
	buildAssistantPrompt,
	parsePlan,
	shelfContext,
	type Shelf
} from './assistant.js';

const shelfLabel: Label = { id: 'L1', name: 'Shelf', multiple: false, order: 0 } as Label;
const ratingLabel: Label = {
	id: 'L2',
	name: 'Rating',
	multiple: false,
	kind: 'number',
	order: 1
} as Label;
const top: LabelValue = {
	id: 'V1',
	labelId: 'L1',
	name: 'Top',
	order: 0,
	createdAt: 0,
	updatedAt: 0,
	deletedAt: null
};

function shelf(): Shelf {
	const a = newBook({
		title: 'DRUNKEN MOLEN',
		authors: ['Pidi Baiq'],
		tags: ['humor'],
		price: 65000,
		currency: 'IDR',
		note: 'gift from mum'
	});
	const b = newBook({ title: 'Al-Asbun', authors: ['Pidi baiq'], labels: { L1: ['V1'] } });
	return { books: [a, b], labels: [shelfLabel, ratingLabel], values: [top], people: [] };
}

describe('Ask AI', () => {
	it('lists the books compactly, with private fields, numbered', () => {
		const s = shelf();
		const { text, refs } = shelfContext(s);
		expect(refs).toEqual([s.books[0]!.id, s.books[1]!.id]);
		const [first, second] = text.split('\n').map((l) => JSON.parse(l));
		expect(first).toMatchObject({ ref: '#1', title: 'DRUNKEN MOLEN', price: '65000 IDR' });
		expect(first.note).toBe('gift from mum');
		expect(second.labels).toEqual({ Shelf: 'Top' });
		const { prompt } = buildAssistantPrompt(s, 'tidy up', [], {
			selected: false,
			locale: 'en',
			today: '2026-12-10'
		});
		expect(prompt).toContain('Shelf: one of [Top]');
		expect(prompt).toContain('User request: tidy up');
		// Without web search it says how to turn it on; with it, it asks for sources.
		expect(prompt).toContain('turn on "Search the web"');
		const web = buildAssistantPrompt(s, 'fill prices', [], {
			selected: true,
			locale: 'en',
			today: '2026-12-10',
			search: true
		}).prompt;
		expect(web).toContain('name the source in "reason"');
		expect(web).not.toContain('turn on "Search the web"');
	});

	it('keeps only real changes to known books, fields and labels', () => {
		const s = shelf();
		const { refs } = shelfContext(s);
		const reply = `Sure! {"answer":"Fixed the caps.","books":["#2","#9"],"changes":[
			{"book":"#1","reason":"caps","set":{"title":"Drunken Molen","authors":["Pidi Baiq"],"isbn13":"x","pageCount":"abc"},
			 "addTags":["Humor","diary"],"labels":{"Shelf":["Middle","Top"],"Nope":["x"]},"numbers":{"Rating":4}},
			{"book":"#2","set":{"authors":["Pidi Baiq"]}},
			{"book":"#7","set":{"title":"ghost"}}
		]}`;
		const plan = parsePlan(reply, refs, s);
		expect(plan.answer).toBe('Fixed the caps.');
		expect(plan.bookIds).toEqual([s.books[1]!.id]);
		const rows = plan.changes.map((c) => `${c.what}: ${c.before} → ${c.after}`);
		expect(rows).toEqual([
			'title: DRUNKEN MOLEN → Drunken Molen',
			'tags: #humor → #humor #diary',
			'Shelf:  → Middle',
			'Rating:  → 4',
			'authors: Pidi baiq → Pidi Baiq'
		]);
	});

	it('applies the kept changes, making missing label values', async () => {
		const s = shelf();
		const { refs } = shelfContext(s);
		const plan = parsePlan(
			`{"answer":"","changes":[{"book":"#1","set":{"title":"Drunken Molen"},"addTags":["diary"],"labels":{"Shelf":["Middle"]},"numbers":{"Rating":4}}]}`,
			refs,
			s
		);
		const books = new Map<string, Book>(s.books.map((b) => [b.id, structuredClone(b)]));
		const made: string[] = [];
		const n = await applyChanges(plan.changes, {
			getBook: async (id) => books.get(id),
			updateBook: async (id, patch) => books.set(id, { ...books.get(id)!, ...patch }),
			valueId: async (_l, name) => (made.push(name), `new-${name}`),
			normalizeTags: (t) => t
		});
		expect(n).toBe(4);
		const b = books.get(s.books[0]!.id)!;
		expect(b.title).toBe('Drunken Molen');
		expect(b.tags).toEqual(['humor', 'diary']);
		expect(b.labels).toEqual({ L1: ['new-Middle'] });
		expect(b.numbers).toEqual({ L2: 4 });
		expect(made).toEqual(['Middle']);
	});
});

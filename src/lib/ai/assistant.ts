/**
 * "Ask AI" on the library: the AI reads the books (all, or the selected ones), answers a
 * question, and may propose changes. Changes are only proposals: the app shows each one
 * (book, field, before → after) and applies only those the user keeps.
 *
 * Works with any provider through `ask` (one prompt, one reply): the reply is JSON, checked
 * here, so the AI can only touch known books, known fields, and existing labels.
 */
import { ownersOf, type Book, type Label, type LabelValue } from '#lib/db/schema.js';
import type { Person } from '#lib/people.js';
import { AiError } from './providers.js';

/** Fields the AI may change, and how each is typed. */
export const EDITABLE = {
	title: 'text',
	subtitle: 'text',
	authors: 'list',
	publisher: 'text',
	publishedDate: 'text',
	pageCount: 'count',
	language: 'text',
	description: 'text',
	note: 'text',
	price: 'number',
	purchaseDate: 'date',
	readingStatus: 'status'
} as const;
export type EditableField = keyof typeof EDITABLE;

export interface Turn {
	role: 'user' | 'ai';
	text: string;
}

/** One proposed change to one book, ready to show and apply. */
export interface Change {
	bookId: string;
	/** For display: the field's name or the label's. */
	what: string;
	before: string;
	after: string;
	/** Why, in the AI's words. */
	reason: string;
	patch: ChangePatch;
}
export type ChangePatch =
	| { kind: 'field'; field: EditableField; value: unknown }
	| { kind: 'tags'; add: string[]; remove: string[] }
	| { kind: 'label'; labelId: string; values: string[] }
	| { kind: 'number'; labelId: string; value: number | null };

export interface Plan {
	answer: string;
	changes: Change[];
	/** Books the answer is about, to show as links. */
	bookIds: string[];
}

export interface Shelf {
	books: Book[];
	labels: Label[];
	values: LabelValue[];
	people: Person[];
}

const MAX_BOOKS = 1500;
const clipText = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** The books as compact JSON lines, numbered #1, #2… (shorter than ids). */
export function shelfContext(s: Shelf): { text: string; refs: string[] } {
	const labelById = new Map(s.labels.map((l) => [l.id, l]));
	const valueById = new Map(s.values.map((v) => [v.id, v]));
	const personById = new Map(s.people.map((p) => [p.id, p.name]));
	const books = s.books.slice(0, MAX_BOOKS);
	const lines = books.map((b, i) => {
		const labels: Record<string, string | number> = {};
		for (const [id, ids] of Object.entries(b.labels ?? {})) {
			const l = labelById.get(id);
			const names = ids.map((v) => valueById.get(v)?.name).filter(Boolean);
			if (l && names.length) labels[l.name] = names.join(', ');
		}
		for (const [id, n] of Object.entries(b.numbers ?? {})) {
			const l = labelById.get(id);
			if (l) labels[l.name] = n;
		}
		const row: Record<string, unknown> = {
			ref: `#${i + 1}`,
			title: b.title,
			subtitle: b.subtitle || undefined,
			authors: b.authors.length ? b.authors : undefined,
			publisher: b.publisher || undefined,
			publishedDate: b.publishedDate || undefined,
			pageCount: b.pageCount ?? undefined,
			language: b.language || undefined,
			isbn: b.isbn13 || undefined,
			labels: Object.keys(labels).length ? labels : undefined,
			tags: b.tags.length ? b.tags : undefined,
			owners: ownersOf(b)
				.map((id) => personById.get(id))
				.filter(Boolean),
			readingStatus: b.readingStatus !== 'none' ? b.readingStatus : undefined,
			price: b.price !== null ? `${b.price} ${b.currency}` : undefined,
			purchaseDate: b.purchaseDate || undefined,
			note: b.note ? clipText(b.note, 300) : undefined,
			description: b.description ? clipText(b.description, 200) : undefined,
			summary: b.aiSummary ? clipText(b.aiSummary, 200) : undefined,
			topics: b.aiTopics.length ? b.aiTopics : undefined
		};
		if (!(row.owners as unknown[]).length) delete row.owners;
		return JSON.stringify(row);
	});
	return { text: lines.join('\n'), refs: books.map((b) => b.id) };
}

function labelsText(s: Shelf): string {
	if (!s.labels.length) return '(none: use tags)';
	return s.labels
		.map((l) => {
			if (l.kind === 'number') return `- ${l.name}: a number per book`;
			const vals = s.values.filter((v) => v.labelId === l.id).map((v) => v.name);
			return `- ${l.name}: ${l.multiple ? 'one or more of' : 'one of'} [${vals.join(', ')}] (a new value may be added if none fits)`;
		})
		.join('\n');
}

/** Shortcut requests on the chips. */
export const PRESETS = {
	organize:
		'Organize my library: for books missing labels or tags, propose fitting label values and a few tags, based on title, authors, description and topics. Prefer label values that already exist. Do not change books that are already labelled sensibly.',
	clean:
		'Clean up my library data: find author names spelled differently for the same person, titles or authors in ALL CAPS or with stray spaces, and missing language, year or page count that you know confidently. Propose fixes; do not guess.',
	recommend:
		'Recommend what I should read next from my books not finished yet, and point out books missing from series or authors I collect (books I do not have: name them in the answer only). No changes.'
} as const;

export function buildAssistantPrompt(
	s: Shelf,
	request: string,
	history: Turn[],
	opts: { selected: boolean; locale: string; today: string; search?: boolean }
): { prompt: string; refs: string[] } {
	const { text, refs } = shelfContext(s);
	const people = s.people.map((p) => p.name).join(', ') || '(none)';
	const talk = history
		.slice(-6)
		.map((t) => `${t.role === 'user' ? 'User' : 'Assistant'}: ${clipText(t.text, 800)}`)
		.join('\n');
	const prompt = `You are the assistant inside "Bookshelf", a personal and family book library app. You help the user understand and tidy their library. Today is ${opts.today}. Reply in the user's language (${opts.locale === 'id' ? 'Indonesian' : 'English'} unless they write in another).

${opts.selected ? `These are the ${s.books.length} books the user selected` : `This is the whole library: ${s.books.length} books`}${s.books.length > MAX_BOOKS ? ` (only the first ${MAX_BOOKS} are listed)` : ''}. One JSON object per line; "ref" identifies the book.
${text}

Labels (the user's own categories):
${labelsText(s)}
People books can belong to: ${people}

${talk ? `Conversation so far:\n${talk}\n\n` : ''}User request: ${request}

Reply with only a JSON object, no other text:
{
  "answer": "your reply to the user, plain text, short paragraphs or '- ' lists, no markdown headings",
  "books": ["#3"],
  "changes": [
    { "book": "#3", "reason": "short why",
      "set": { "<field>": <value> },
      "addTags": ["tag"], "removeTags": ["tag"],
      "labels": { "<label name>": ["<value>"] },
      "numbers": { "<number label name>": 4 } }
  ]
}
Rules:
- "books": refs of books your answer talks about (may be empty).
- "changes": only when the user asks for changes or the request implies them (organize, clean up, fix, label, tag, set...). Otherwise [].
- Fields "set" may change: ${Object.keys(EDITABLE).join(', ')}. authors is a list of names; pageCount a whole number; price a number in the book's currency; purchaseDate YYYY-MM-DD; readingStatus one of none, reading, finished.
- "labels" replaces that label's values on the book; use only the labels listed above. Use "numbers" for number labels.
${
	opts.search
		? `- You can search the web. Use it for facts not in the list (prices, years, page counts, series). For each value you found, name the source in "reason" (e.g. "Gramedia.com, Rp 89.000"). Prices: the lowest current new-copy price you found, as a number in the book's currency (IDR when it has none). Skip books you can't find.`
		: `- You cannot search the web now. If the request needs facts from the web (prices, reviews, missing details), say in "answer" that the user can turn on "Search the web" below and ask again; propose no guessed values.`
}
- Never invent facts: leave a field alone if you are not sure.
- Keep each change minimal: include only what changes. At most 200 changes.`;
	return { prompt, refs };
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

function jsonOf(text: string): Record<string, unknown> {
	const start = text.indexOf('{');
	const end = text.lastIndexOf('}');
	if (start < 0 || end <= start) throw new AiError('the reply had no JSON');
	try {
		return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
	} catch {
		throw new AiError('the reply was not valid JSON');
	}
}

/** How a field's value reads in the preview. */
export function showValue(field: EditableField, v: unknown, currency = ''): string {
	if (v === null || v === undefined || v === '') return '';
	if (Array.isArray(v)) return v.join(', ');
	if (field === 'price') return `${v}${currency ? ` ${currency}` : ''}`;
	return String(v);
}

function cleanField(field: EditableField, v: unknown): { ok: boolean; value: unknown } {
	switch (EDITABLE[field]) {
		case 'text':
			return typeof v === 'string' ? { ok: true, value: v.trim() } : { ok: false, value: null };
		case 'list': {
			const list = (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [])
				.map(str)
				.filter(Boolean);
			return { ok: Array.isArray(v) || typeof v === 'string', value: list };
		}
		case 'count': {
			if (v === null) return { ok: true, value: null };
			const n = Number(v);
			return Number.isInteger(n) && n > 0 && n < 100_000
				? { ok: true, value: n }
				: { ok: false, value: null };
		}
		case 'number': {
			if (v === null) return { ok: true, value: null };
			const n = Number(v);
			return Number.isFinite(n) && n >= 0 ? { ok: true, value: n } : { ok: false, value: null };
		}
		case 'date':
			if (v === null || v === '') return { ok: true, value: null };
			return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
				? { ok: true, value: v }
				: { ok: false, value: null };
		case 'status':
			return v === 'none' || v === 'reading' || v === 'finished'
				? { ok: true, value: v }
				: { ok: false, value: null };
	}
}

/** Exact, so a fix of capitals ("Pidi baiq" → "Pidi Baiq") counts as a change. */
const sameList = (a: string[], b: string[]) =>
	a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Reads the AI's reply into an answer and checked changes: unknown books, fields and labels
 * are dropped, and so is anything that would not change the book.
 */
export function parsePlan(text: string, refs: string[], s: Shelf): Plan {
	const data = jsonOf(text);
	const byRef = (r: unknown) => {
		const m = /^#?(\d+)$/.exec(str(r));
		return m ? refs[Number(m[1]) - 1] : undefined;
	};
	const bookById = new Map(s.books.map((b) => [b.id, b]));
	const labelByName = new Map(s.labels.map((l) => [l.name.toLowerCase(), l]));
	const changes: Change[] = [];
	const rawChanges = (Array.isArray(data.changes) ? data.changes : []).slice(0, 200);
	for (const raw of rawChanges) {
		if (!raw || typeof raw !== 'object') continue;
		const c = raw as Record<string, unknown>;
		const id = byRef(c.book);
		const book = id ? bookById.get(id) : undefined;
		if (!book) continue;
		const reason = str(c.reason);
		const set = c.set && typeof c.set === 'object' ? (c.set as Record<string, unknown>) : {};
		for (const [k, v] of Object.entries(set)) {
			if (!(k in EDITABLE)) continue;
			const field = k as EditableField;
			const { ok, value } = cleanField(field, v);
			if (!ok) continue;
			const current = (book as unknown as Record<string, unknown>)[field] ?? null;
			const same = Array.isArray(value)
				? sameList(value as string[], (current as string[]) ?? [])
				: (value ?? '') === (current ?? '');
			if (same) continue;
			changes.push({
				bookId: book.id,
				what: field,
				before: showValue(field, current, book.currency),
				after: showValue(field, value, book.currency),
				reason,
				patch: { kind: 'field', field, value }
			});
		}
		const have = new Set(book.tags.map((t) => t.toLowerCase()));
		const add = (Array.isArray(c.addTags) ? c.addTags : [])
			.map(str)
			.filter((t) => t && t.length <= 40 && !have.has(t.toLowerCase()));
		const remove = (Array.isArray(c.removeTags) ? c.removeTags : [])
			.map(str)
			.filter((t) => have.has(t.toLowerCase()));
		if (add.length || remove.length) {
			const next = [
				...book.tags.filter((t) => !remove.some((r) => r.toLowerCase() === t.toLowerCase())),
				...add
			];
			changes.push({
				bookId: book.id,
				what: 'tags',
				before: book.tags.map((t) => `#${t}`).join(' '),
				after: next.map((t) => `#${t}`).join(' '),
				reason,
				patch: { kind: 'tags', add, remove }
			});
		}
		const labels =
			c.labels && typeof c.labels === 'object' ? (c.labels as Record<string, unknown>) : {};
		for (const [name, v] of Object.entries(labels)) {
			const l = labelByName.get(name.trim().toLowerCase());
			if (!l || l.kind === 'number') continue;
			let wanted = (Array.isArray(v) ? v : [v]).map(str).filter(Boolean);
			if (!l.multiple) wanted = wanted.slice(0, 1);
			const names = (ids: string[]) =>
				ids.map((id) => s.values.find((x) => x.id === id)?.name ?? '').filter(Boolean);
			const current = names(book.labels[l.id] ?? []);
			if (sameList([...wanted].sort(), [...current].sort())) continue;
			changes.push({
				bookId: book.id,
				what: l.name,
				before: current.join(', '),
				after: wanted.join(', '),
				reason,
				patch: { kind: 'label', labelId: l.id, values: wanted }
			});
		}
		const numbers =
			c.numbers && typeof c.numbers === 'object' ? (c.numbers as Record<string, unknown>) : {};
		for (const [name, v] of Object.entries(numbers)) {
			const l = labelByName.get(name.trim().toLowerCase());
			if (!l || l.kind !== 'number') continue;
			const n = v === null ? null : Number(v);
			if (n !== null && !Number.isFinite(n)) continue;
			const current = book.numbers?.[l.id] ?? null;
			if (n === current) continue;
			changes.push({
				bookId: book.id,
				what: l.name,
				before: current === null ? '' : String(current),
				after: n === null ? '' : String(n),
				reason,
				patch: { kind: 'number', labelId: l.id, value: n }
			});
		}
	}
	const bookIds = (Array.isArray(data.books) ? data.books : [])
		.map(byRef)
		.filter((id): id is string => !!id && bookById.has(id))
		.filter((id, i, a) => a.indexOf(id) === i)
		.slice(0, 50);
	const answer = str(data.answer);
	if (!answer && !changes.length) throw new AiError('the reply was empty');
	return { answer, changes, bookIds };
}

export interface ApplyDeps {
	getBook(id: string): Promise<Book | undefined>;
	updateBook(id: string, patch: Partial<Book>): Promise<unknown>;
	/** A choice label's value by name, made if missing. */
	valueId(labelId: string, name: string): Promise<string>;
	normalizeTags(tags: string[]): string[];
}

/** Applies the kept changes, a book at a time (read fresh, so edits made meanwhile stay). */
export async function applyChanges(changes: Change[], deps: ApplyDeps): Promise<number> {
	const byBook = new Map<string, Change[]>();
	for (const c of changes) byBook.set(c.bookId, [...(byBook.get(c.bookId) ?? []), c]);
	let done = 0;
	for (const [id, list] of byBook) {
		const book = await deps.getBook(id);
		if (!book || book.deletedAt !== null) continue;
		const patch: Partial<Book> = {};
		let tags = [...book.tags];
		let labels = { ...book.labels };
		let numbers = { ...(book.numbers ?? {}) };
		for (const c of list) {
			const p = c.patch;
			if (p.kind === 'field') (patch as Record<string, unknown>)[p.field] = p.value;
			else if (p.kind === 'tags') {
				const drop = new Set(p.remove.map((t) => t.toLowerCase()));
				tags = deps.normalizeTags([...tags.filter((t) => !drop.has(t.toLowerCase())), ...p.add]);
				patch.tags = tags;
			} else if (p.kind === 'label') {
				const ids: string[] = [];
				for (const name of p.values) ids.push(await deps.valueId(p.labelId, name));
				labels = { ...labels, [p.labelId]: ids };
				patch.labels = labels;
			} else {
				numbers = { ...numbers };
				if (p.value === null) delete numbers[p.labelId];
				else numbers[p.labelId] = p.value;
				patch.numbers = numbers;
			}
		}
		await deps.updateBook(id, patch);
		done += list.length;
	}
	return done;
}

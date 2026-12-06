import { describe, expect, it } from 'vitest';
import {
	authorKey,
	findExactDuplicates,
	findPossibleDuplicateGroups,
	isPossibleDuplicate,
	similarity,
	titleKey,
	type DupBook
} from '#lib/duplicates.js';

function mk(id: string, title: string, authors: string[], extra: Partial<DupBook> = {}): DupBook {
	return {
		id,
		isbn13: null,
		title,
		authors,
		titleKey: titleKey(title),
		authorKeys: authors.map(authorKey),
		duplicateDismissedWith: [],
		...extra
	};
}

describe('keys', () => {
	it('titleKey normalizes', () => {
		expect(titleKey('The Hobbit!')).toBe('hobbit');
		expect(titleKey('  A  Tale, of Two ')).toBe('tale of two');
		expect(titleKey('Bumi Manusia é')).toBe('bumi manusia e');
	});
	it('authorKey sorts tokens', () => {
		expect(authorKey('Tolkien, J.R.R.')).toBe(authorKey('J.R.R. Tolkien'));
		expect(authorKey('Pramoédya Ananta Toer')).toBe(authorKey('pramoedya ananta toer'));
	});
});

describe('similarity', () => {
	it('bounds', () => {
		expect(similarity('abc', 'abc')).toBe(1);
		expect(similarity('abc', 'xyz')).toBe(0);
		expect(similarity('', '')).toBe(0);
	});
});

describe('findExactDuplicates', () => {
	it('matches by isbn13', () => {
		const a = mk('1', 'X', [], { isbn13: '9780000000002' });
		const b = mk('2', 'Y', [], { isbn13: '9780000000019' });
		expect(findExactDuplicates('9780000000002', [a, b])).toEqual([a]);
	});
});

describe('isPossibleDuplicate', () => {
	const hirata = ['Andrea Hirata'];
	it('fuzzy same author', () => {
		expect(
			isPossibleDuplicate(mk('1', 'Laskar Pelangi', hirata), mk('2', 'Laskar pelangi.', hirata))
		).toBe(true);
	});
	it('different titles', () => {
		expect(isPossibleDuplicate(mk('1', 'Bumi', hirata), mk('2', 'Bulan', hirata))).toBe(false);
	});
	it('dismissed either way', () => {
		const a = mk('1', 'Laskar Pelangi', hirata, { duplicateDismissedWith: ['2'] });
		const b = mk('2', 'Laskar Pelangi', hirata);
		expect(isPossibleDuplicate(a, b)).toBe(false);
		expect(isPossibleDuplicate(b, a)).toBe(false);
	});
	it('same id or empty title', () => {
		const a = mk('1', 'Laskar Pelangi', hirata);
		expect(isPossibleDuplicate(a, a)).toBe(false);
		expect(isPossibleDuplicate(mk('1', '!!', []), mk('2', '!!', []))).toBe(false);
	});
	it('no authors requires identical keys', () => {
		expect(
			isPossibleDuplicate(mk('1', 'Laskar Pelangi', []), mk('2', 'Laskar pelangi', hirata))
		).toBe(true);
		expect(
			isPossibleDuplicate(
				mk('1', 'Laskar Pelangi Edisi', []),
				mk('2', 'Laskar Pelangi Edisj', hirata)
			)
		).toBe(false);
	});
	it('different authors', () => {
		expect(
			isPossibleDuplicate(
				mk('1', 'Laskar Pelangi', hirata),
				mk('2', 'Laskar Pelangi', ['Other Person'])
			)
		).toBe(false);
	});
});

describe('findPossibleDuplicateGroups', () => {
	it('connects A~B, B~C', () => {
		const au = ['Andrea Hirata'];
		const a = mk('1', 'Laskar Pelangi Satu', au);
		const b = mk('2', 'Laskar Pelangi Satu.', au);
		const c = mk('3', 'Laskar Pelangi Satu!', au);
		const d = mk('4', 'Something else', au);
		const groups = findPossibleDuplicateGroups([a, b, c, d]);
		expect(groups).toHaveLength(1);
		expect(groups[0].map((x) => x.id).sort()).toEqual(['1', '2', '3']);
	});
	it('includes exact isbn pairs', () => {
		const a = mk('1', 'Foo', [], { isbn13: '9780000000002' });
		const b = mk('2', 'Totally Different', [], { isbn13: '9780000000002' });
		expect(findPossibleDuplicateGroups([a, b])).toHaveLength(1);
	});
	it('dismissed isbn pair is not grouped', () => {
		const a = mk('1', 'Foo', [], { isbn13: '9780000000002', duplicateDismissedWith: ['2'] });
		const b = mk('2', 'Bar', [], { isbn13: '9780000000002' });
		expect(findPossibleDuplicateGroups([a, b])).toHaveLength(0);
	});
});

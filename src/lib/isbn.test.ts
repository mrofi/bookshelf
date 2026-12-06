import { describe, expect, it } from 'vitest';
import {
	cleanIsbn,
	isValidIsbn10,
	isValidIsbn13,
	isbn10to13,
	isbn13to10,
	parseIsbn
} from '#lib/isbn.js';

describe('isbn', () => {
	it('cleanIsbn strips non digit/X and uppercases', () => {
		expect(cleanIsbn('0-8044-2957-x')).toBe('080442957X');
		expect(cleanIsbn(' 978 0306 ')).toBe('9780306');
	});
	it('validates isbn10 and isbn13', () => {
		expect(isValidIsbn10('0306406152')).toBe(true);
		expect(isValidIsbn10('080442957X')).toBe(true);
		expect(isValidIsbn10('0306406153')).toBe(false);
		expect(isValidIsbn13('9780306406157')).toBe(true);
		expect(isValidIsbn13('9780306406158')).toBe(false);
		expect(isValidIsbn13('8992761111113')).toBe(false);
	});
	it('converts between formats', () => {
		expect(isbn10to13('0306406152')).toBe('9780306406157');
		expect(isbn13to10('9780306406157')).toBe('0306406152');
		expect(isbn13to10('9791034304547')).toBeNull();
	});
	it('parseIsbn', () => {
		expect(parseIsbn('978-0-306-40615-7')).toEqual({
			isbn13: '9780306406157',
			isbn10: '0306406152'
		});
		expect(parseIsbn('0-8044-2957-X')).toEqual({ isbn13: '9780804429573', isbn10: '080442957X' });
		expect(parseIsbn('9791034304547')?.isbn10).toBeNull();
		expect(parseIsbn('9780306406158')).toBeNull();
		expect(parseIsbn('8992761111113')).toBeNull();
		expect(parseIsbn('')).toBeNull();
	});
});

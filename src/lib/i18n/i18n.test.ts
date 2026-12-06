import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from './en.js';
import { id } from './id.js';
import { formatDate, formatPrice, i18n, initLocale, setLocale, t } from './index.svelte.js';

function keys(o: object, prefix = ''): string[] {
	return Object.entries(o)
		.flatMap(([k, v]) =>
			typeof v === 'object' && v !== null ? keys(v, prefix + k + '.') : [prefix + k]
		)
		.sort();
}

describe('i18n', () => {
	beforeEach(() => {
		localStorage.clear();
		setLocale('en');
	});

	it('translates in en and id', () => {
		expect(t('library.title')).toBe('Library');
		setLocale('id');
		expect(t('library.title')).toBe('Koleksi');
	});

	it('interpolates params', () => {
		expect(t('scan.duplicateFound', { title: 'Dune' })).toContain('Dune');
	});

	it('returns the key when missing', () => {
		expect(t('nope.missing')).toBe('nope.missing');
	});

	it('persists locale and sets html lang', () => {
		setLocale('id');
		expect(localStorage.getItem('locale')).toBe('id');
		expect(document.documentElement.lang).toBe('id');
		setLocale('en');
		initLocale();
		expect(i18n.locale).toBe('en');
		localStorage.setItem('locale', 'id');
		initLocale();
		expect(i18n.locale).toBe('id');
	});

	it('formats price and date by locale', () => {
		setLocale('id');
		const p = formatPrice(150000, 'IDR');
		expect(p).toContain('Rp');
		expect(p).toContain('150.000');
		expect(formatDate(0)).toMatch(/1970/);
	});

	it('en and id have identical key sets', () => {
		expect(keys(id)).toEqual(keys(en));
	});

	it('formatPrice falls back on an invalid currency code', () => {
		expect(formatPrice(5, 'NOPE!')).toBe('5 NOPE!');
		expect(formatPrice(5, '')).toBe('5 ');
	});

	describe('with unavailable storage', () => {
		afterEach(() => vi.restoreAllMocks());
		it('setLocale and initLocale do not throw', () => {
			vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
				throw new Error('denied');
			});
			vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
				throw new Error('denied');
			});
			expect(() => setLocale('id')).not.toThrow();
			expect(i18n.locale).toBe('id');
			expect(() => initLocale()).not.toThrow();
			expect(i18n.locale).toBe('en');
		});
	});
});

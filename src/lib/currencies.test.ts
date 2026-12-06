import { describe, expect, it } from 'vitest';
import { CURRENCIES, parsePrice } from './currencies.js';

describe('parsePrice', () => {
	it('returns null for empty or blank input', () => {
		expect(parsePrice('', 'en')).toBeNull();
		expect(parsePrice('   ', 'id')).toBeNull();
	});
	it('accepts plain digits in both locales', () => {
		expect(parsePrice('150000', 'id')).toBe(150000);
		expect(parsePrice('150000', 'en')).toBe(150000);
	});
	it('reads id grouping and decimals', () => {
		expect(parsePrice('150.000', 'id')).toBe(150000);
		expect(parsePrice('1.250.000,50', 'id')).toBe(1250000.5);
		expect(parsePrice('12,5', 'id')).toBe(12.5);
	});
	it('reads en grouping and decimals', () => {
		expect(parsePrice('12.50', 'en')).toBe(12.5);
		expect(parsePrice('1,234.50', 'en')).toBe(1234.5);
	});
	it('returns null for garbage and negatives', () => {
		expect(parsePrice('abc', 'en')).toBeNull();
		expect(parsePrice('1.2.3,4,5', 'id')).toBeNull();
		expect(parsePrice('-5', 'en')).toBeNull();
	});
});

describe('CURRENCIES', () => {
	it('starts with IDR then the head list', () => {
		expect(CURRENCIES.slice(0, 9)).toEqual([
			'IDR',
			'USD',
			'EUR',
			'GBP',
			'SGD',
			'MYR',
			'JPY',
			'AUD',
			'CNY'
		]);
	});
	it('has no duplicates', () => {
		expect(new Set(CURRENCIES).size).toBe(CURRENCIES.length);
	});
});

import { describe, expect, it } from 'vitest';
import { bookTrustUrl } from './reviews.js';

describe('bookTrustUrl', () => {
	it('searches books by title', () => {
		expect(bookTrustUrl('The Gruffalo')).toBe(
			'https://www.booktrust.org.uk/search/?q=The%20Gruffalo&isBook=true'
		);
	});
	it('drops a subtitle or series note', () => {
		expect(bookTrustUrl('Room on the Broom: A Picture Book')).toContain(
			'q=Room%20on%20the%20Broom&'
		);
		expect(bookTrustUrl('Matilda (Puffin Classics)')).toContain('q=Matilda&');
	});
	it('gives nothing without a title', () => {
		expect(bookTrustUrl('  ')).toBeNull();
	});
});

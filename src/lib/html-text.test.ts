import { describe, expect, it } from 'vitest';
import { htmlToText, looksLikeHtml } from './html-text.js';

describe('htmlToText', () => {
	it('turns paragraphs into blank-line-separated text and decodes entities', () => {
		expect(
			htmlToText(
				'<p>&quot;Hiruplah hanya Cinta!&quot;</p><p>Memang &amp; benar.</p><p>Karena itu&#8230;</p>'
			)
		).toBe('"Hiruplah hanya Cinta!"\n\nMemang & benar.\n\nKarena itu…');
	});

	it('keeps line breaks, list items and drops other tags', () => {
		expect(htmlToText('a<br>b<br/><b>c</b><ul><li>x</li><li>y</li></ul>')).toBe(
			'a\nb\nc\n• x\n• y'
		);
	});

	it('decodes hex, apostrophe and nbsp entities', () => {
		expect(htmlToText('it&#39;s&nbsp;&#x41;&apos;')).toBe("it's A'");
	});

	it('leaves plain text alone', () => {
		expect(htmlToText('Plain text, 3 < 4.')).toBe('Plain text, 3 < 4.');
	});
});

describe('looksLikeHtml', () => {
	it('detects tags and entities only', () => {
		expect(looksLikeHtml('<p>x</p>')).toBe(true);
		expect(looksLikeHtml('a &quot;b&quot;')).toBe(true);
		expect(looksLikeHtml('3 < 4 & 5')).toBe(false);
	});
});

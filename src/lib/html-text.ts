const NAMED: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	nbsp: ' ',
	hellip: '…',
	mdash: '—',
	ndash: '–',
	lsquo: '‘',
	rsquo: '’',
	ldquo: '“',
	rdquo: '”'
};

const TAG = /<\/?[a-z][^>]*>/i;
const ENTITY = /&(#\d+|#x[0-9a-f]+|[a-z]+);/i;

/** True when `s` contains an HTML tag or entity (as Google Books descriptions often do). */
export function looksLikeHtml(s: string): boolean {
	return TAG.test(s) || ENTITY.test(s);
}

function decodeEntities(s: string): string {
	return s.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
		if (e[0] === '#') {
			const code =
				e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
			return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
		}
		return NAMED[e.toLowerCase()] ?? m;
	});
}

/** Converts simple description HTML to plain text: paragraphs become blank lines. */
export function htmlToText(html: string): string {
	if (!looksLikeHtml(html)) return html;
	const text = html
		.replace(/<br\s*\/?>/gi, '\n')
		.replace(/<li[^>]*>/gi, '\n• ')
		.replace(/<\/(p|div|h[1-6]|blockquote)>/gi, '\n\n')
		.replace(/<\/?[a-z][^>]*>/gi, '');
	return decodeEntities(text)
		.split('\n')
		.map((l) => l.replace(/[ \t ]+/g, ' ').trim())
		.join('\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

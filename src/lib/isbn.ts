export function cleanIsbn(raw: string): string {
	return raw.replace(/[^0-9Xx]/g, '').toUpperCase();
}

function check13(first12: string): string {
	let sum = 0;
	for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
	return String((10 - (sum % 10)) % 10);
}

function check10(first9: string): string {
	let sum = 0;
	for (let i = 0; i < 9; i++) sum += Number(first9[i]) * (10 - i);
	const r = (11 - (sum % 11)) % 11;
	return r === 10 ? 'X' : String(r);
}

export function isValidIsbn10(s: string): boolean {
	return /^\d{9}[\dX]$/.test(s) && check10(s.slice(0, 9)) === s[9];
}

export function isValidIsbn13(s: string): boolean {
	return /^97[89]\d{10}$/.test(s) && check13(s.slice(0, 12)) === s[12];
}

export function isbn10to13(isbn10: string): string {
	const body = '978' + isbn10.slice(0, 9);
	return body + check13(body);
}

export function isbn13to10(isbn13: string): string | null {
	if (!isbn13.startsWith('978')) return null;
	const body = isbn13.slice(3, 12);
	return body + check10(body);
}

export function parseIsbn(raw: string): { isbn13: string; isbn10: string | null } | null {
	const s = cleanIsbn(raw);
	if (s.length === 10 && isValidIsbn10(s)) return { isbn13: isbn10to13(s), isbn10: s };
	if (s.length === 13 && isValidIsbn13(s)) return { isbn13: s, isbn10: isbn13to10(s) };
	return null;
}

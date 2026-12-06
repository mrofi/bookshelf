const HEAD = ['IDR', 'USD', 'EUR', 'GBP', 'SGD', 'MYR', 'JPY', 'AUD', 'CNY'];

function build(): string[] {
	let rest: string[] = [];
	try {
		const f = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] })
			.supportedValuesOf;
		if (f) rest = f.call(Intl, 'currency');
	} catch {
		// fall back to the head list only
	}
	return [...new Set([...HEAD, ...rest])];
}

export const CURRENCIES: string[] = build();

/**
 * Parses a user-typed price. 'id' uses "." for thousands and "," for decimals;
 * 'en' the reverse. Plain digits work in both. Empty or invalid input gives null.
 */
export function parsePrice(input: string, locale: 'en' | 'id'): number | null {
	const s = input.trim().replace(/\s+/g, '');
	if (!s) return null;
	const [group, decimal] = locale === 'id' ? ['.', ','] : [',', '.'];
	const parts = s.split(decimal);
	if (parts.length > 2) return null;
	const intPart = parts[0].split(group).join('');
	const frac = parts[1] ?? '';
	if (!/^\d*$/.test(intPart) || !/^\d*$/.test(frac)) return null;
	if (!intPart && !frac) return null;
	const n = Number(`${intPart || '0'}${frac ? '.' + frac : ''}`);
	return Number.isFinite(n) ? n : null;
}

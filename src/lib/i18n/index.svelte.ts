import { en } from './en.js';
import { id } from './id.js';

export type Locale = 'en' | 'id';

const dictionaries: Record<Locale, object> = { en, id };
const intlTag: Record<Locale, string> = { en: 'en-US', id: 'id-ID' };

export const i18n = $state<{ locale: Locale }>({ locale: 'en' });

export function setLocale(l: Locale): void {
	i18n.locale = l;
	try {
		if (typeof localStorage !== 'undefined') localStorage.setItem('locale', l);
	} catch {
		// storage unavailable; locale still applies for this session
	}
	if (typeof document !== 'undefined') document.documentElement.lang = l;
}

export function initLocale(): void {
	let stored: string | null = null;
	try {
		stored = typeof localStorage !== 'undefined' ? localStorage.getItem('locale') : null;
	} catch {
		// storage unavailable; fall back to default
	}
	const l: Locale = stored === 'id' || stored === 'en' ? stored : 'en';
	i18n.locale = l;
	if (typeof document !== 'undefined') document.documentElement.lang = l;
}

function lookup(dict: object, key: string): string | undefined {
	let cur: unknown = dict;
	for (const part of key.split('.')) {
		if (typeof cur !== 'object' || cur === null || !(part in cur)) return undefined;
		cur = (cur as Record<string, unknown>)[part];
	}
	return typeof cur === 'string' ? cur : undefined;
}

export function t(key: string, params?: Record<string, string | number>): string {
	const raw = lookup(dictionaries[i18n.locale], key) ?? lookup(en, key) ?? key;
	if (!params) return raw;
	return raw.replace(/\{(\w+)\}/g, (m, name: string) =>
		name in params ? String(params[name]) : m
	);
}

export function formatPrice(amount: number, currency: string): string {
	try {
		return new Intl.NumberFormat(intlTag[i18n.locale], {
			style: 'currency',
			currency,
			maximumFractionDigits: currency === 'IDR' ? 0 : undefined
		}).format(amount);
	} catch (e) {
		if (e instanceof RangeError) return `${amount} ${currency}`;
		throw e;
	}
}

/** A plain number in the app's language (number labels), up to two decimals. */
export function formatNumber(n: number): string {
	return new Intl.NumberFormat(intlTag[i18n.locale], { maximumFractionDigits: 2 }).format(n);
}

export function formatDate(ms: number): string {
	return new Intl.DateTimeFormat(intlTag[i18n.locale], { dateStyle: 'medium' }).format(
		new Date(ms)
	);
}

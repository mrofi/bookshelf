import type { Book } from '#lib/db/schema.js';
import { amazonCoverUrl, openLibraryCoverUrl, timeoutSignal, type FetchFn } from './providers.js';

export interface CoverCandidate {
	url: string;
	source: 'openlibrary' | 'amazon';
}

/** Most other editions a title search adds; their covers are usually the same art. */
const MAX_SEARCH_COVERS = 8;

/**
 * Cover images the user can pick from. Every URL is on a host that allows the app to
 * download it (CORS), so a pick can be saved on the device. ISBN-keyed covers come first;
 * misses show as broken or 1x1 images and the picker hides them.
 */
export async function findCoverCandidates(
	book: Pick<Book, 'isbn13' | 'title' | 'authors'>,
	fetchFn: FetchFn = fetch
): Promise<CoverCandidate[]> {
	const out: CoverCandidate[] = [];
	if (book.isbn13) {
		out.push({ url: openLibraryCoverUrl(book.isbn13), source: 'openlibrary' });
		const amazon = amazonCoverUrl(book.isbn13);
		if (amazon) out.push({ url: amazon, source: 'amazon' });
	}
	const title = book.title.trim();
	if (title) {
		// Title only: author spellings differ between sources ("DK" vs "DK Publishing").
		const params = new URLSearchParams({ title, fields: 'cover_i', limit: '20' });
		try {
			const res = await fetchFn(`https://openlibrary.org/search.json?${params}`, {
				signal: timeoutSignal()
			});
			if (res.ok) {
				const data = (await res.json()) as { docs?: { cover_i?: unknown }[] };
				const ids = new Set<number>();
				for (const d of data.docs ?? []) {
					if (typeof d.cover_i === 'number' && d.cover_i > 0) ids.add(d.cover_i);
					if (ids.size >= MAX_SEARCH_COVERS) break;
				}
				for (const id of ids)
					out.push({
						url: `https://covers.openlibrary.org/b/id/${id}-L.jpg`,
						source: 'openlibrary'
					});
			}
		} catch {
			// offline or slow: the ISBN covers and the web search still work
		}
	}
	return out;
}

/** An image search for the user to copy a cover from, then paste it in. */
export function imageSearchUrl(book: Pick<Book, 'isbn13' | 'title' | 'authors'>): string {
	const words = book.title.trim()
		? [book.title.trim(), book.authors[0] ?? '', 'book cover']
		: [book.isbn13 ?? '', 'book cover'];
	const q = words.filter(Boolean).join(' ');
	return `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(q)}`;
}

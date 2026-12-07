import { isPlaceholder } from '#lib/lookup/cover.js';
import { timeoutSignal, type FetchFn } from '#lib/lookup/providers.js';

export type PastedCover =
	| { kind: 'image'; blob: Blob }
	| { kind: 'url'; url: string }
	| { kind: 'none' }
	| { kind: 'unsupported' };

function asImageUrl(text: string): string | null {
	const t = text.trim();
	if (!/^https?:\/\/\S+$/i.test(t)) return null;
	try {
		return new URL(t).href;
	} catch {
		return null;
	}
}

interface ClipboardItemLike {
	types: readonly string[];
	getType(type: string): Promise<Blob>;
}

/** Picks an image (preferred) or an image URL from async-clipboard items. */
export async function fromClipboardItems(
	items: readonly ClipboardItemLike[]
): Promise<PastedCover> {
	for (const item of items) {
		const type = item.types.find((t) => t.startsWith('image/'));
		if (type) return { kind: 'image', blob: await item.getType(type) };
	}
	for (const item of items) {
		if (!item.types.includes('text/plain')) continue;
		const url = asImageUrl(await (await item.getType('text/plain')).text());
		if (url) return { kind: 'url', url };
	}
	return { kind: 'none' };
}

/** Same, from a paste event's DataTransfer. */
export function fromDataTransfer(dt: DataTransfer | null): PastedCover {
	if (!dt) return { kind: 'none' };
	for (const file of Array.from(dt.files)) {
		if (file.type.startsWith('image/')) return { kind: 'image', blob: file };
	}
	const url = asImageUrl(dt.getData('text/plain'));
	return url ? { kind: 'url', url } : { kind: 'none' };
}

/** Reads the system clipboard (needs the async Clipboard API and the user's permission). */
export async function readClipboardCover(): Promise<PastedCover> {
	if (typeof navigator === 'undefined' || !navigator.clipboard?.read)
		return { kind: 'unsupported' };
	try {
		return await fromClipboardItems(await navigator.clipboard.read());
	} catch {
		// Permission denied or nothing readable: the Ctrl+V / long-press paste path still works.
		return { kind: 'unsupported' };
	}
}

/** Same URL with a throwaway query parameter, so the request misses any cached copy. */
function uncached(url: string): string {
	const u = new URL(url);
	u.searchParams.set('_fresh', String(Date.now()));
	return u.href;
}

async function tryDownload(url: string, fetchFn: FetchFn): Promise<Blob | null | 'blocked'> {
	try {
		const res = await fetchFn(url, { signal: timeoutSignal() });
		if (!res.ok) return null;
		const blob = await res.blob();
		if (!blob.type.startsWith('image/') || blob.size === 0 || isPlaceholder(blob)) return null;
		return blob;
	} catch {
		return 'blocked';
	}
}

/**
 * Downloads an image URL. Fails (null) when the site doesn't allow cross-origin reads,
 * when the response isn't an image, or when it is a "no image" placeholder.
 *
 * The service worker may hold an unreadable ("opaque") copy of the image, saved when an
 * <img> showed it. A cross-origin read of that copy fails, so a blocked first attempt is
 * retried once with a URL the cache doesn't know.
 */
export async function downloadImage(url: string, fetchFn: FetchFn = fetch): Promise<Blob | null> {
	const first = await tryDownload(url, fetchFn);
	if (first !== 'blocked') return first;
	let retry: string;
	try {
		retry = uncached(url);
	} catch {
		return null;
	}
	const second = await tryDownload(retry, fetchFn);
	return second === 'blocked' ? null : second;
}

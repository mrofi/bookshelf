/**
 * The app's icon on this phone: the default, a symbol on a colour, or the user's own picture.
 * It shows as the logo and the browser tab's icon at once, and goes to the home screen through
 * the web app manifest (see app-icon-server.ts): new installs use it, and Chrome updates an
 * installed app's icon when it next checks the manifest (it may ask first).
 *
 * Kept per device in localStorage; the small picture also lets app.html set the tab icon
 * before the app starts.
 */
import { ICON_COOKIE, ICON_SIZE } from '#lib/app-icon-server.js';
import { challengeHeaders } from '#lib/challenge.js';

export type AppIconChoice =
	{ kind: 'default' } | { kind: 'icon'; icon: string; color: string } | { kind: 'image' };

const KEY = { choice: 'bookshelf:app-icon', small: 'bookshelf:app-icon-small' };
const DEFAULT_FAVICON = '/favicon.svg';
const DEFAULT_TOUCH = '/icons/apple-touch-icon.png';

function read(): { choice: AppIconChoice; small: string | null } {
	try {
		const choice = JSON.parse(localStorage.getItem(KEY.choice) ?? 'null') as AppIconChoice | null;
		const small = localStorage.getItem(KEY.small);
		if (choice && choice.kind !== 'default' && small) return { choice, small };
	} catch {
		// unreadable: the default
	}
	return { choice: { kind: 'default' }, small: null };
}

/** For the UI: what is chosen, and a small PNG of it (null for the default). */
export const appIcon = $state(
	typeof localStorage === 'undefined'
		? { choice: { kind: 'default' } as AppIconChoice, small: null as string | null }
		: read()
);

function setLink(rel: string, href: string) {
	let link = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
	if (!link) {
		link = document.createElement('link');
		link.rel = rel;
		document.head.appendChild(link);
	}
	link.href = href;
	if (rel === 'icon') link.type = href.startsWith('data:image/png') ? 'image/png' : 'image/svg+xml';
}

/** Puts the current icon on the tab (and for iOS's "Add to Home Screen"). */
export function showAppIcon(): void {
	setLink('icon', appIcon.small ?? DEFAULT_FAVICON);
	setLink('apple-touch-icon', appIcon.small ?? DEFAULT_TOUCH);
}

function canvasOf(size: number) {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = size;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('2d context unavailable');
	return { canvas, ctx };
}

const toBlob = (canvas: HTMLCanvasElement) =>
	new Promise<Blob>((resolve, reject) =>
		canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png')
	);

async function loadImage(src: string): Promise<HTMLImageElement> {
	const img = new Image();
	img.src = src;
	await img.decode();
	return img;
}

/**
 * The icon as a full-bleed square PNG: the colour (a gradient, like the preview) and the
 * symbol's SVG (from the rendered preview) centred at about half the size, which keeps it
 * inside the circle Android cuts icons to.
 */
export async function renderSymbolIcon(svg: SVGElement, color: string): Promise<Blob> {
	const { canvas, ctx } = canvasOf(ICON_SIZE);
	const g = ctx.createLinearGradient(0, 0, ICON_SIZE, ICON_SIZE);
	g.addColorStop(0, color);
	g.addColorStop(1, shade(color, 0.7));
	ctx.fillStyle = g;
	ctx.fillRect(0, 0, ICON_SIZE, ICON_SIZE);
	const copy = svg.cloneNode(true) as SVGElement;
	copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
	copy.setAttribute('width', '24');
	copy.setAttribute('height', '24');
	copy.setAttribute('stroke', '#ffffff');
	copy.removeAttribute('class');
	const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(copy.outerHTML)}`;
	const img = await loadImage(url);
	const s = ICON_SIZE * 0.5;
	ctx.drawImage(img, (ICON_SIZE - s) / 2, (ICON_SIZE - s) / 2, s, s);
	return toBlob(canvas);
}

/** "#rrggbb" darkened towards black (k = 1 keeps it). */
function shade(hex: string, k: number): string {
	const n = parseInt(hex.slice(1), 16);
	const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => Math.round(x * k));
	return `rgb(${c.join(',')})`;
}

/** A picture as the icon: a centred square crop, full-bleed. */
export async function renderImageIcon(file: Blob): Promise<Blob> {
	const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
	try {
		const { canvas, ctx } = canvasOf(ICON_SIZE);
		const side = Math.min(bmp.width, bmp.height);
		ctx.drawImage(
			bmp,
			(bmp.width - side) / 2,
			(bmp.height - side) / 2,
			side,
			side,
			0,
			0,
			ICON_SIZE,
			ICON_SIZE
		);
		return await toBlob(canvas);
	} finally {
		bmp.close();
	}
}

async function smallOf(png: Blob): Promise<string> {
	const img = await loadImage(URL.createObjectURL(png));
	try {
		const { canvas, ctx } = canvasOf(128);
		ctx.drawImage(img, 0, 0, 128, 128);
		return canvas.toDataURL('image/png');
	} finally {
		URL.revokeObjectURL(img.src);
	}
}

export class IconFailed extends Error {
	constructor(readonly code: string) {
		super(code);
	}
}

/** Uses `png` (512×512) as the app's icon on this phone. */
export async function setAppIcon(png: Blob, choice: Exclude<AppIconChoice, { kind: 'default' }>) {
	const small = await smallOf(png);
	let hash: string | null = null;
	try {
		// The icon always goes to the app's own server (its manifest lists it).
		const res = await fetch('/api/icon', {
			method: 'POST',
			headers: { 'content-type': 'image/png', ...(await challengeHeaders('')) },
			body: png
		});
		if (res.ok) hash = ((await res.json()) as { hash: string }).hash;
		else if (res.status === 429) throw new IconFailed('slow-down');
	} catch (e) {
		if (e instanceof IconFailed) throw e;
		// Offline: the logo and tab change now; the home screen keeps its icon.
	}
	if (hash)
		document.cookie = `${ICON_COOKIE}=${hash}; path=/; max-age=31536000; samesite=lax; secure`;
	appIcon.choice = choice;
	appIcon.small = small;
	try {
		localStorage.setItem(KEY.choice, JSON.stringify(choice));
		localStorage.setItem(KEY.small, small);
	} catch {
		// full: applies for this visit
	}
	showAppIcon();
	return { homeScreen: !!hash };
}

/** Back to the Bookshelf icon. */
export function resetAppIcon(): void {
	document.cookie = `${ICON_COOKIE}=; path=/; max-age=0; samesite=lax; secure`;
	appIcon.choice = { kind: 'default' };
	appIcon.small = null;
	try {
		localStorage.removeItem(KEY.choice);
		localStorage.removeItem(KEY.small);
	} catch {
		// nothing kept
	}
	showAppIcon();
}

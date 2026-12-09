import { describe, expect, it } from 'vitest';
import { customSpec, hexToOklch, oklchToHex, swatch, themeCss, THEMES } from './theme';
import {
	handleIconRequest,
	iconFromCookie,
	isIconPng,
	manifestWithIcon,
	type IconStore
} from './app-icon-server';

describe('themes', () => {
	it('converts colours both ways', () => {
		for (const hex of ['#2563eb', '#7a342b', '#16a34a', '#000000', '#ffffff']) {
			const [L, C, H] = hexToOklch(hex);
			expect(oklchToHex(L, C, H)).toBe(hex);
		}
		expect(hexToOklch('#ffffff')[0]).toBeCloseTo(1, 3);
	});

	it('makes light and dark variables for a theme', () => {
		const css = themeCss(THEMES.ocean);
		expect(css).toContain(':root[data-palette="theme"]{--background:oklch(');
		expect(css).toContain(':root[data-palette="theme"].dark{');
		expect(css.match(/--primary:/g)).toHaveLength(2);
	});

	it('a custom colour keeps its hue, with readable lightness', () => {
		const pale = customSpec('#fde68a'); // very light yellow
		expect(pale.lightL).toBeLessThanOrEqual(0.6);
		expect(Math.round(pale.accentH)).toBe(Math.round(hexToOklch('#fde68a')[2]));
		expect(swatch({ id: 'custom', color: '#2563eb' }, 'light').primary).toMatch(/^#[0-9a-f]{6}$/);
		expect(swatch({ id: 'bookshelf' }, 'dark').background).toBe('#1a1511');
	});
});

function png(w: number, h: number): Uint8Array {
	const b = new Uint8Array(40);
	b.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
	const v = new DataView(b.buffer);
	v.setUint32(16, w);
	v.setUint32(20, h);
	return b;
}

describe('app icon server', () => {
	it('takes only 512×512 PNGs', () => {
		expect(isIconPng(png(512, 512))).toBe(true);
		expect(isIconPng(png(256, 256))).toBe(false);
		expect(isIconPng(new TextEncoder().encode('<svg></svg>'))).toBe(false);
	});

	it('reads the cookie', () => {
		const h = 'a'.repeat(64);
		expect(iconFromCookie(`x=1; bs_icon=${h}; y=2`)).toBe(h);
		expect(iconFromCookie('bs_icon=nothex')).toBeNull();
		expect(iconFromCookie(null)).toBeNull();
	});

	it('stores an icon by its content and serves it', async () => {
		const m = new Map<string, ArrayBuffer>();
		const store: IconStore = {
			getBytes: async (k) => m.get(k) ?? null,
			put: async (k, v) => void m.set(k, v)
		};
		const bad = await handleIconRequest(
			new Request('https://x.test/api/icon', { method: 'POST', body: png(64, 64) as BodyInit }),
			store
		);
		expect(bad!.status).toBe(400);
		const res = await handleIconRequest(
			new Request('https://x.test/api/icon', { method: 'POST', body: png(512, 512) as BodyInit }),
			store
		);
		const { hash, url } = (await res!.json()) as { hash: string; url: string };
		expect(hash).toMatch(/^[a-f0-9]{64}$/);
		const got = await handleIconRequest(new Request(`https://x.test${url}`), store);
		expect(got!.headers.get('content-type')).toBe('image/png');
		expect(new Uint8Array(await got!.arrayBuffer())).toEqual(png(512, 512));
		expect(
			(await handleIconRequest(
				new Request(`https://x.test/api/icon/${'b'.repeat(64)}.png`),
				store
			))!.status
		).toBe(404);
		expect(await handleIconRequest(new Request('https://x.test/api/other'), store)).toBeNull();
	});

	it('puts the icon in the manifest', () => {
		const m = manifestWithIcon(
			{ name: 'Bookshelf', icons: [{ src: '/icons/icon-192.png' }] },
			'c'.repeat(64)
		);
		expect(m.name).toBe('Bookshelf');
		expect(m.icons.map((i) => i.purpose)).toEqual(['any', 'maskable']);
		expect(m.icons[0]!.src).toBe(`/api/icon/${'c'.repeat(64)}.png`);
	});
});

describe('shared page colours', () => {
	it('gives plain colours for a theme, none for the default', async () => {
		const { pageColors } = await import('./theme');
		expect(pageColors(undefined)).toBeNull();
		expect(pageColors({ id: 'bookshelf' })).toBeNull();
		const c = pageColors({ id: 'forest' })!;
		for (const v of [...Object.values(c.light), ...Object.values(c.dark)])
			expect(v).toMatch(/^#[0-9a-f]{6}$/);
	});

	it('the page keeps only plain colours and uses them', async () => {
		const { parseShareInput, renderSharePage } = await import('./share-page');
		const { pageColors } = await import('./theme');
		const colors = pageColors({ id: 'ocean' })!;
		const p = parseShareInput({ name: 'X', books: [{ title: 'A' }], colors });
		expect(p.colors).toEqual(colors);
		const bad = { ...colors, light: { ...colors.light, bg: 'red;}body{display:none' } };
		expect(parseShareInput({ name: 'X', books: [], colors: bad }).colors).toBeNull();
		expect(parseShareInput({ name: 'X', books: [] }).colors).toBeNull();
		const html = renderSharePage(
			{ v: 1, ...p, createdAt: 0, updatedAt: 0, tokenHash: '' },
			'abc',
			'https://x.test'
		);
		expect(html).toContain(`--accent:${colors.light.accent}`);
		expect(html).toContain(
			`name="theme-color" media="(prefers-color-scheme: dark)" content="${colors.dark.bg}"`
		);
	});
});

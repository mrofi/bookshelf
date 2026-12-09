/**
 * Colour themes. The default ("Bookshelf") is layout.css as it is; every other theme is made
 * from a spec (an accent colour and a tint for the greys) into the same CSS variables, for
 * light and dark, and put in a <style> on the page with `data-palette` on <html> (mode-watcher owns data-theme).
 *
 * The choice is per device (localStorage), and the CSS is kept there too, so the small script
 * in app.html applies it before the first paint (no flash of the default colours).
 */

export interface ThemeSpec {
	/** Accent (buttons, links, focus) as OKLCH hue and chroma. */
	accentH: number;
	accentC: number;
	/** Tint of the backgrounds and greys. */
	baseH: number;
	baseC: number;
	/** Lightness of the accent in light and dark mode (defaults 0.5 and 0.78). */
	lightL?: number;
	darkL?: number;
}

export const THEMES = {
	slate: { accentH: 257, accentC: 0.05, baseH: 257, baseC: 0.012, lightL: 0.35, darkL: 0.85 },
	graphite: { accentH: 0, accentC: 0, baseH: 0, baseC: 0, lightL: 0.25, darkL: 0.92 },
	forest: { accentH: 152, accentC: 0.11, baseH: 140, baseC: 0.012, lightL: 0.45 },
	ocean: { accentH: 240, accentC: 0.13, baseH: 230, baseC: 0.012 },
	rose: { accentH: 12, accentC: 0.16, baseH: 15, baseC: 0.01 },
	violet: { accentH: 295, accentC: 0.16, baseH: 290, baseC: 0.012 }
} as const satisfies Record<string, ThemeSpec>;

export type PresetTheme = keyof typeof THEMES;
export type ThemeChoice =
	{ id: 'bookshelf' } | { id: PresetTheme } | { id: 'custom'; color: string };
export const THEME_IDS = [
	'bookshelf',
	...(Object.keys(THEMES) as PresetTheme[]),
	'custom'
] as const;

const KEY = { choice: 'bookshelf:theme', css: 'bookshelf:theme-css', bars: 'bookshelf:theme-bars' };

// ---- colour maths (OKLab, Björn Ottosson) ----

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

/** "#rrggbb" → [L, C, H]. */
export function hexToOklch(hex: string): [number, number, number] {
	const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
	const n = m ? parseInt(m[1]!, 16) : 0;
	const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => toLinear(x / 255)) as [
		number,
		number,
		number
	];
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
	const mm = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
	const L = 0.2104542553 * l + 0.793617785 * mm - 0.0040720468 * s;
	const A = 1.9779984951 * l - 2.428592205 * mm + 0.4505937099 * s;
	const B = 0.0259040371 * l + 0.7827717662 * mm - 0.808675766 * s;
	const C = Math.hypot(A, B);
	const H = ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360;
	return [L, C, C < 1e-4 ? 0 : H];
}

/** OKLCH → "#rrggbb", clipped into sRGB. */
export function oklchToHex(L: number, C: number, H: number): string {
	const a = C * Math.cos((H * Math.PI) / 180);
	const b = C * Math.sin((H * Math.PI) / 180);
	const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
	const rgb = [
		4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
		-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
		-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
	];
	return (
		'#' +
		rgb
			.map((c) =>
				Math.round(Math.min(1, Math.max(0, toGamma(c))) * 255)
					.toString(16)
					.padStart(2, '0')
			)
			.join('')
	);
}

const ok = (L: number, C: number, H: number) =>
	`oklch(${+L.toFixed(3)} ${+C.toFixed(3)} ${+H.toFixed(1)})`;

/** A custom colour as a spec: its hue and strength, greys tinted to match. */
export function customSpec(hex: string): ThemeSpec {
	const [L, C, H] = hexToOklch(hex);
	return {
		accentH: H,
		accentC: Math.min(C, 0.2),
		baseH: H,
		baseC: Math.min(C * 0.12, 0.014),
		lightL: Math.min(0.6, Math.max(0.3, L)),
		darkL: Math.min(0.85, Math.max(0.72, L))
	};
}

/** The theme's CSS variables in one mode. */
export function themeVars(t: ThemeSpec, mode: 'light' | 'dark'): Record<string, string> {
	const b = (L: number, k = 1) => ok(L, t.baseC * k, t.baseH);
	const a = (L: number, k = 1) => ok(L, t.accentC * k, t.accentH);
	if (mode === 'light') {
		const primary = a(t.lightL ?? 0.5);
		return {
			background: b(0.985, 0.8),
			foreground: b(0.21, 1.5),
			card: b(0.995, 0.5),
			'card-foreground': b(0.21, 1.5),
			popover: b(0.995, 0.5),
			'popover-foreground': b(0.21, 1.5),
			primary,
			'primary-foreground': b(0.985, 0.5),
			secondary: b(0.955),
			'secondary-foreground': b(0.28, 1.5),
			muted: b(0.958),
			'muted-foreground': b(0.5, 2),
			accent: a(0.94, 0.25),
			'accent-foreground': b(0.28, 1.5),
			border: b(0.905),
			input: b(0.905),
			ring: a(0.62, 0.8),
			sidebar: b(0.965),
			'sidebar-foreground': b(0.21, 1.5),
			'sidebar-primary': primary,
			'sidebar-primary-foreground': b(0.985, 0.5),
			'sidebar-accent': a(0.94, 0.25),
			'sidebar-accent-foreground': b(0.28, 1.5),
			'sidebar-border': b(0.905),
			'sidebar-ring': a(0.62, 0.8)
		};
	}
	const primary = a(t.darkL ?? 0.78);
	return {
		background: b(0.19),
		foreground: b(0.95, 0.8),
		card: b(0.225),
		'card-foreground': b(0.95, 0.8),
		popover: b(0.245),
		'popover-foreground': b(0.95, 0.8),
		primary,
		'primary-foreground': b(0.2),
		secondary: b(0.28),
		'secondary-foreground': b(0.95, 0.8),
		muted: b(0.27),
		'muted-foreground': b(0.72, 2),
		accent: a(0.31, 0.3),
		'accent-foreground': b(0.95, 0.8),
		border: 'oklch(1 0 0 / 11%)',
		input: 'oklch(1 0 0 / 15%)',
		ring: a(0.7, 0.8),
		sidebar: b(0.21),
		'sidebar-foreground': b(0.95, 0.8),
		'sidebar-primary': primary,
		'sidebar-primary-foreground': b(0.2),
		'sidebar-accent': a(0.3, 0.3),
		'sidebar-accent-foreground': b(0.95, 0.8),
		'sidebar-border': 'oklch(1 0 0 / 10%)',
		'sidebar-ring': a(0.7, 0.8)
	};
}

const block = (sel: string, vars: Record<string, string>) =>
	`${sel}{${Object.entries(vars)
		.map(([k, v]) => `--${k}:${v}`)
		.join(';')}}`;

/** The CSS for a theme, active while <html data-palette="theme">. */
export function themeCss(t: ThemeSpec): string {
	return (
		block(':root[data-palette="theme"]', themeVars(t, 'light')) +
		block(':root[data-palette="theme"].dark', themeVars(t, 'dark'))
	);
}

export function specOf(c: ThemeChoice): ThemeSpec | null {
	if (c.id === 'bookshelf') return null;
	if (c.id === 'custom') return customSpec(c.color);
	return THEMES[c.id];
}

/** Background and accent colours (hex) of a theme, for swatches and the browser's bar. */
export function swatch(c: ThemeChoice, mode: 'light' | 'dark') {
	const t = specOf(c);
	if (!t)
		return mode === 'light'
			? { background: '#faf6ee', primary: '#7a342b' }
			: { background: '#1a1511', primary: '#e8b860' };
	return mode === 'light'
		? {
				background: oklchToHex(0.985, t.baseC * 0.8, t.baseH),
				primary: oklchToHex(t.lightL ?? 0.5, t.accentC, t.accentH)
			}
		: {
				background: oklchToHex(0.19, t.baseC, t.baseH),
				primary: oklchToHex(t.darkL ?? 0.78, t.accentC, t.accentH)
			};
}

/** The shared page's colours for a theme (null: the page's own, matching Bookshelf). */
export function pageColors(c: ThemeChoice | undefined) {
	const t = c ? specOf(c) : null;
	if (!t) return null;
	const b = (L: number, k = 1) => oklchToHex(L, t.baseC * k, t.baseH);
	return {
		light: {
			bg: b(0.975, 1.2),
			fg: b(0.21, 1.5),
			muted: b(0.5, 2),
			card: b(0.995, 0.5),
			line: b(0.9, 1.2),
			accent: oklchToHex(t.lightL ?? 0.5, t.accentC, t.accentH)
		},
		dark: {
			bg: b(0.19),
			fg: b(0.95, 0.8),
			muted: b(0.72, 2),
			card: b(0.235),
			line: b(0.32),
			accent: oklchToHex(t.darkL ?? 0.78, t.accentC, t.accentH)
		}
	};
}

export function readTheme(): ThemeChoice {
	try {
		const c = JSON.parse(localStorage.getItem(KEY.choice) ?? 'null') as ThemeChoice | null;
		if (c && (THEME_IDS as readonly string[]).includes(c.id)) {
			if (c.id === 'custom' && !/^#[0-9a-f]{6}$/i.test(c.color)) return { id: 'bookshelf' };
			return c;
		}
	} catch {
		// unreadable: the default
	}
	return { id: 'bookshelf' };
}

/** Applies a theme now and keeps it for next time (also for the script in app.html). */
export function applyTheme(c: ThemeChoice): void {
	const t = specOf(c);
	const root = document.documentElement;
	let style = document.getElementById('app-theme') as HTMLStyleElement | null;
	if (t) {
		const css = themeCss(t);
		if (!style) {
			style = document.createElement('style');
			style.id = 'app-theme';
			document.head.appendChild(style);
		}
		style.textContent = css;
		root.dataset.palette = 'theme';
	} else {
		style?.remove();
		delete root.dataset.palette;
	}
	// The phone's status bar follows the page.
	const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
	for (const m of metas) {
		const dark = (m.media ?? '').includes('dark');
		m.content = swatch(c, dark ? 'dark' : 'light').background;
	}
	try {
		localStorage.setItem(KEY.choice, JSON.stringify(c));
		if (t) {
			localStorage.setItem(KEY.css, themeCss(t));
			localStorage.setItem(
				KEY.bars,
				`${swatch(c, 'light').background},${swatch(c, 'dark').background}`
			);
		} else {
			localStorage.removeItem(KEY.css);
			localStorage.removeItem(KEY.bars);
		}
	} catch {
		// private mode: applies for this visit only
	}
}

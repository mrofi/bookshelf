// Regenerates the favicon and PWA PNG icons from one book glyph.
// sharp is deliberately not a project dependency; run with:
//   mkdir /tmp/icons && npm i --prefix /tmp/icons sharp
//   SHARP_DIR=/tmp/icons node scripts/generate-icons.mjs
// Outputs are committed, so this only needs re-running when the glyph changes.
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const sharp = createRequire(`${process.env.SHARP_DIR}/`)('sharp');

const BG = '#7a342b'; // --primary (light): oxblood
const PAPER = '#faf6ee'; // --background (light): cream
const AMBER = '#ebb25f'; // --primary (dark): lamp-light

const glyph = `
	<path d="M250 150C214 128 156 120 100 132V376C156 364 214 372 250 396Z" fill="${PAPER}"/>
	<path d="M262 150C298 128 356 120 412 132V376C356 364 298 372 262 396Z" fill="${PAPER}"/>
	<path d="M328 124h38v128l-19-17-19 17Z" fill="${AMBER}"/>`;

// glyph occupies x 100-412 (of 512); `scale` shrinks it about the centre for maskable safe zone.
const svg = (bg, scale = 1) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
	${bg}
	<g transform="translate(256 256) scale(${scale}) translate(-256 -256)">${glyph}</g>
</svg>`;

const rounded = svg(`<rect width="512" height="512" rx="112" fill="${BG}"/>`);
const full = svg(`<rect width="512" height="512" fill="${BG}"/>`);
const maskable = svg(`<rect width="512" height="512" fill="${BG}"/>`, 0.8);

writeFileSync('static/favicon.svg', rounded);
const png = (s, size, out) => sharp(Buffer.from(s)).resize(size, size).png().toFile(out);
await png(rounded, 192, 'static/icons/icon-192.png');
await png(rounded, 512, 'static/icons/icon-512.png');
await png(maskable, 512, 'static/icons/icon-maskable-512.png');
// iOS applies its own rounding, so it gets a full-bleed square.
await png(full, 180, 'static/icons/apple-touch-icon.png');

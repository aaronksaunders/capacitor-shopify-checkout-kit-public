// Renders the Ridgeline icon and splash sources into demo-app/resources/ from inline SVG, for
// `npm run assets` (@capacitor/assets) to turn into every iOS and Android size.
//
//   node scripts/make-brand-assets.mjs && npm run assets   (in demo-app/)
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const out = fileURLToPath(new URL('../resources/', import.meta.url));
mkdirSync(out, { recursive: true });

/** The ridge mark: a far peak (faded) behind a near one, drawn in a 24-unit box. Same as BrandMark.tsx. */
const mark = (color) => `
  <path d="M9 19 15.5 7 22 19Z" fill="${color}" opacity="0.6"/>
  <path d="M2 19 9.5 5 17 19Z" fill="${color}"/>`;

/** Brand gradient background, `size` pixels square. */
const gradient = (size) => `
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#1d3fbf"/><stop offset="0.6" stop-color="#2f55e4"/><stop offset="1" stop-color="#5b7cff"/>
  </linearGradient></defs>
  <rect width="${size}" height="${size}" fill="url(#g)"/>`;

/** The mark centred in a `size` box, scaled to `scale` of it. */
const centredMark = (size, scale, color = '#ffffff') => {
  const unit = (size * scale) / 24;
  const offset = (size - size * scale) / 2;
  return `<g transform="translate(${offset} ${offset - unit}) scale(${unit})">${mark(color)}</g>`;
};

/** Writes an SVG string as a PNG. */
const png = (name, svg) => sharp(Buffer.from(svg)).png().toFile(out + name);

/** Wraps `body` in an SVG document `size` pixels square. */
const svg = (size, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${body}</svg>`;

/** Splash: mark above the wordmark on a solid background. */
const splash = (background) =>
  svg(
    2732,
    `<rect width="2732" height="2732" fill="${background}"/>
     ${centredMark(2732, 0.16)}
     <text x="1366" y="1640" text-anchor="middle" font-family="Helvetica Neue, Arial, sans-serif" font-size="150"
       font-weight="800" letter-spacing="-3" fill="#ffffff">Ridgeline</text>`,
  );

await Promise.all([
  png('icon-only.png', svg(1024, gradient(1024) + centredMark(1024, 0.6))),
  // Android adaptive icon: the foreground must fit the inner 66% safe zone.
  png('icon-foreground.png', svg(1024, centredMark(1024, 0.42))),
  png('icon-background.png', svg(1024, gradient(1024))),
  png('splash.png', splash('#1d3fbf')),
  png('splash-dark.png', splash('#0b1430')),
]);
console.log('brand assets written to resources/');

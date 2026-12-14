// Generates the PNG icons in public/ from the Kaam logo mark. Run: npm run icons -w @kaam/client
import { Resvg } from '@resvg/resvg-js';
import process from 'node:process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
mkdirSync(out, { recursive: true });

const TICK = 'M8.5 14.5l3.5 3.5 7.5-8';
const mark = (rx, scale) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28">
  <rect width="28" height="28" rx="${rx}" fill="#2F4FD8"/>
  <g transform="translate(14 14) scale(${scale}) translate(-14 -14)">
    <path d="${TICK}" fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
</svg>`;

const render = (svg, size, name) => {
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
  writeFileSync(join(out, name), png);
  process.stdout.write(`${name} ${png.length} bytes\n`);
};

const rounded = mark(8, 1);
// Maskable: full-bleed square, tick shrunk into the central safe zone.
const maskable = mark(0, 0.8);
render(rounded, 192, 'icon-192.png');
render(rounded, 512, 'icon-512.png');
render(maskable, 512, 'icon-maskable-512.png');
// iOS rounds the corners itself, so the touch icon is full bleed.
render(mark(0, 1), 180, 'apple-touch-icon.png');
render(rounded, 48, 'favicon.png');
writeFileSync(join(out, 'favicon.svg'), rounded);

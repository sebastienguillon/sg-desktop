/**
 * Draws the app icon and writes every file the installers, the window and the README use, from the
 * geometry below: `build/icon.icns` (macOS), `build/icon.ico` (Windows), `build/icons/*.png`
 * (Linux) and `docs/brand/icon.svg`. Run it after changing the design: `pnpm icons`.
 *
 * The icon is the list of the app: three rows, each a tile with a play mark and two lines of text,
 * the middle one selected, its title in the color of its tile. The tiles run from coral to magenta
 * through hot pink (`#ff0088`, the kit's accent), on the near-black of the apps' dark window
 * (`#141518`), matching the other apps. No text, since font rendering varies. At 32 px and under,
 * versions snapped to the pixel grid replace the scaled-down drawing.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

/** The kit's dark window, and the slate steps for the selected band and unselected text lines. */
const GROUND = '#141518';
/** The band behind the selected row, a step above the ground. */
const BAND = '#25282e';
const TITLE = '#595d65';
const SUBTITLE = '#32363d';
interface Row {
  /** Its tile: coral, hot pink (the kit's accent) and magenta, top to bottom. */
  readonly fill: string;
  /** The lengths of its title and of the line under it, as a fraction of the room for text. */
  readonly title: number;
  readonly subtitle: number;
  /** The same lengths in pixels, at 32 and at 16 px. */
  readonly px32: readonly [title: number, subtitle: number];
  readonly px16: readonly [title: number, subtitle: number];
  readonly selected: boolean;
}

const ROWS: readonly Row[] = [
  { fill: '#ff5a56', title: 1, subtitle: 0.5, px32: [14, 7], px16: [9, 5], selected: false },
  { fill: '#ff0088', title: 0.86, subtitle: 0.62, px32: [12, 8], px16: [7, 6], selected: true },
  { fill: '#d233c3', title: 0.94, subtitle: 0.42, px32: [13, 6], px16: [8, 4], selected: false },
];

/** Two decimals: enough for a 1024 px drawing, and keeps the SVG files readable. */
const n = (value: number): number => Math.round(value * 100) / 100;

/** A rounded rectangle, as a path, so that a mark can be cut out of it. */
function roundedRect(x: number, y: number, width: number, height: number, r: number): string {
  return (
    `M${n(x + r)} ${n(y)}H${n(x + width - r)}A${n(r)} ${n(r)} 0 0 1 ${n(x + width)} ${n(y + r)}` +
    `V${n(y + height - r)}A${n(r)} ${n(r)} 0 0 1 ${n(x + width - r)} ${n(y + height)}` +
    `H${n(x + r)}A${n(r)} ${n(r)} 0 0 1 ${n(x)} ${n(y + height - r)}` +
    `V${n(y + r)}A${n(r)} ${n(r)} 0 0 1 ${n(x + r)} ${n(y)}Z`
  );
}

const pill = (x: number, y: number, width: number, height: number, fill: string): string =>
  `<rect x="${n(x)}" y="${n(y)}" width="${n(width)}" height="${n(height)}" rx="${n(height / 2)}" fill="${fill}"/>`;

/**
 * The ground and its three rows, for a ground of side `side` at (`at`, `at`). Proportions are
 * fractions of the side, so the macOS and full-bleed variants are the same drawing at two scales.
 */
function drawing(at: number, side: number): string {
  const inset = side * 0.15;
  const tile = side * 0.205;
  const gap = (side - inset * 2 - tile * 3) / 2;
  const textX = at + inset + tile + gap;
  const textWidth = side - inset * 2 - tile - gap;
  const corner = tile * 0.125;
  // The play mark: a triangle a little right of the center of its tile, where its weight is.
  const markHeight = tile * 0.44;
  const markWidth = markHeight * 0.9;
  const rows = ROWS.map((row, index) => {
    const x = at + inset;
    const y = at + inset + index * (tile + gap);
    const pad = gap / 2;
    const band = row.selected
      ? `<rect x="${n(x - pad)}" y="${n(y - pad)}" width="${n(side - inset * 2 + pad * 2)}" height="${n(tile + pad * 2)}" rx="${n(corner + pad)}" fill="${BAND}"/>`
      : '';
    const left = x + tile / 2 + markWidth * 0.12 - markWidth / 2;
    const middle = y + tile / 2;
    const mark = `M${n(left)} ${n(middle - markHeight / 2)}L${n(left + markWidth)} ${n(middle)}L${n(left)} ${n(middle + markHeight / 2)}Z`;
    const title = pill(
      textX,
      y + tile * 0.12,
      textWidth * row.title,
      tile * 0.3,
      row.selected ? row.fill : TITLE,
    );
    const subtitle = pill(textX, y + tile * 0.58, textWidth * row.subtitle, tile * 0.3, SUBTITLE);
    return `${band}<path fill="${row.fill}" fill-rule="evenodd" d="${roundedRect(x, y, tile, tile, corner)}${mark}"/>${title}${subtitle}`;
  });
  const ground = `<rect x="${n(at)}" y="${n(at)}" width="${n(side)}" height="${n(side)}" rx="${n(side * 0.2245)}" fill="${GROUND}"/>`;
  return ground + rows.join('');
}

const svg = (size: number, body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">${body}</svg>`;

/** macOS: the ground on Apple's icon grid (824 of 1024), with its drop shadow. */
const MAC = svg(
  1024,
  '<defs><filter id="shadow" x="-10%" y="-10%" width="120%" height="125%">' +
    '<feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#000" flood-opacity="0.32"/>' +
    `</filter></defs><g filter="url(#shadow)">${drawing(100, 824)}</g>`,
);

/** Windows and Linux: the same drawing, nearly full bleed. */
const FULL = svg(1024, drawing(32, 960));

/**
 * Snapped to the pixel grid at 32 px: 6 px tiles 2 px apart, each with a play mark of two columns
 * cut out, and two 2 px lines beside it; the selected row on a band 1 px wider all around.
 */
const PX32 = svg(
  32,
  `<rect x="2" y="2" width="28" height="28" rx="6.5" fill="${GROUND}"/>${ROWS.map((row, index) => {
    const y = 5 + index * 8;
    const band = row.selected
      ? `<rect x="4" y="${y - 1}" width="24" height="8" rx="1.5" fill="${BAND}"/>`
      : '';
    const mark = `M7 ${y + 1}h1v1h1v2h-1v1h-1Z`;
    const title = pill(13, y + 1, row.px32[0], 2, row.selected ? row.fill : TITLE);
    const subtitle = pill(13, y + 4, row.px32[1], 2, SUBTITLE);
    return `${band}<path fill="${row.fill}" fill-rule="evenodd" d="${roundedRect(5, y, 6, 6, 1)}${mark}"/>${title}${subtitle}`;
  }).join('')}`,
);

/**
 * Snapped to the pixel grid at 16 px: 4 px tiles 1 px apart, no mark, a 2 px title and a 1 px line
 * beside each; the selected row is told by its title alone.
 */
const PX16 = svg(
  16,
  `<rect width="16" height="16" rx="3.5" fill="${GROUND}"/>${ROWS.map((row, index) => {
    const y = 1 + index * 5;
    const title = row.selected ? row.fill : TITLE;
    return (
      `<rect x="1" y="${y}" width="4" height="4" fill="${row.fill}"/>` +
      `<rect x="6" y="${y}" width="${row.px16[0]}" height="2" fill="${title}"/>` +
      `<rect x="6" y="${y + 3}" width="${row.px16[1]}" height="1" fill="${SUBTITLE}"/>`
    );
  }).join('')}`,
);

/** The source drawn at each size: snapped to the pixel grid up to 32 px, scaled down from 1024 above. */
function sourceFor(size: number, large: string): string {
  if (size <= 16) {
    return PX16;
  }
  return size <= 32 ? PX32 : large;
}

const png = (source: string, size: number): Promise<Buffer> =>
  sharp(Buffer.from(source), {
    density: (72 * size) / Number(/viewBox="0 0 (\d+)/.exec(source)?.[1]),
  })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toBuffer();

/**
 * An `ic04`/`ic05` entry: macOS reads no PNG at 16 and 32 px, but ARGB planes, each run-length
 * encoded. Literal runs of up to 128 bytes are valid encoding, and these images are tiny.
 */
async function argb(source: string, size: 16 | 32): Promise<Buffer> {
  const rgba = await sharp(Buffer.from(source), { density: 72 }).ensureAlpha().raw().toBuffer();
  const planes = [3, 0, 1, 2].map((channel) => {
    const plane = Buffer.alloc(size * size);
    for (let pixel = 0; pixel < plane.length; pixel++) {
      plane[pixel] = rgba[pixel * 4 + channel] ?? 0;
    }
    const runs: Buffer[] = [];
    for (let at = 0; at < plane.length; at += 128) {
      const run = plane.subarray(at, at + 128);
      runs.push(Buffer.from([run.length - 1]), run);
    }
    return Buffer.concat(runs);
  });
  return Buffer.concat([Buffer.from('ARGB', 'ascii'), ...planes]);
}

/** An .icns, by OSType (https://en.wikipedia.org/wiki/Apple_Icon_Image_format). */
async function icns(): Promise<Buffer> {
  const entries: [string, () => Promise<Buffer>][] = [
    ['ic04', () => argb(PX16, 16)],
    ['ic05', () => argb(PX32, 32)],
    // Retina entries draw the design at twice its size: 16 pt at 32 px is the 32 px drawing.
    ['ic11', () => png(PX32, 32)],
    ['ic12', () => png(MAC, 64)],
    ['ic07', () => png(MAC, 128)],
    ['ic13', () => png(MAC, 256)],
    ['ic08', () => png(MAC, 256)],
    ['ic14', () => png(MAC, 512)],
    ['ic09', () => png(MAC, 512)],
    ['ic10', () => png(MAC, 1024)],
  ];
  const chunks = await Promise.all(
    entries.map(async ([type, image]) => {
      const data = await image();
      const header = Buffer.alloc(8);
      header.write(type, 0, 'ascii');
      header.writeUInt32BE(data.length + 8, 4);
      return Buffer.concat([header, data]);
    }),
  );
  const header = Buffer.alloc(8);
  header.write('icns', 0, 'ascii');
  header.writeUInt32BE(8 + chunks.reduce((total, chunk) => total + chunk.length, 0), 4);
  return Buffer.concat([header, ...chunks]);
}

/** An .ico of PNG entries (https://en.wikipedia.org/wiki/ICO_(file_format)). */
async function ico(): Promise<Buffer> {
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const images = await Promise.all(sizes.map((size) => png(sourceFor(size, FULL), size)));
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((size, index) => {
    const at = 6 + index * 16;
    const image = images[index] ?? Buffer.alloc(0);
    header.writeUInt8(size % 256, at);
    header.writeUInt8(size % 256, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(image.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += image.length;
  });
  return Buffer.concat([header, ...images]);
}

await rm('build/icons', { recursive: true, force: true });
await mkdir('build/icons', { recursive: true });
await mkdir('docs/brand', { recursive: true });
await writeFile('build/icon.icns', await icns());
await writeFile('build/icon.ico', await ico());
for (const size of [16, 32, 48, 64, 128, 256, 512, 1024]) {
  await writeFile(`build/icons/${size}x${size}.png`, await png(sourceFor(size, FULL), size));
}
await writeFile('docs/brand/icon.svg', `${MAC}\n`);
console.log('Icons written to build/ and docs/brand/icon.svg');

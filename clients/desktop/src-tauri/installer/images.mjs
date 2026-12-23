// Draws the pictures of the MSI installer from the logo. Run it after changing the logo:
//   node clients/desktop/src-tauri/installer/images.mjs
// The sizes are WiX's. Windows writes black text on top: in the banner on the left, in the dialog
// to the right of the panel. So those parts stay white.
import { readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';

const here = (path) => new URL(path, import.meta.url);
const logo = readFileSync(here('../../../connect/logo.svg'));
const ACCENT = '#0975c3'; // --accent in clients/connect/connect.css
const PANEL = '#e6f1f9'; // ACCENT at 10 % on white

/** A 24-bit BMP, which sharp can't write: rows from bottom to top, BGR, padded to 4 bytes. */
function bmp(rgb, width, height) {
  const stride = Math.ceil((width * 3) / 4) * 4;
  const file = Buffer.alloc(54 + stride * height);
  file.write('BM');
  file.writeUInt32LE(file.length, 2);
  file.writeUInt32LE(54, 10);
  file.writeUInt32LE(40, 14);
  file.writeInt32LE(width, 18);
  file.writeInt32LE(height, 22);
  file.writeUInt16LE(1, 26);
  file.writeUInt16LE(24, 28);
  file.writeUInt32LE(stride * height, 34);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 3;
      const to = 54 + (height - 1 - y) * stride + x * 3;
      file[to] = rgb[from + 2];
      file[to + 1] = rgb[from + 1];
      file[to + 2] = rgb[from];
    }
  }
  return file;
}

async function draw(name, width, height, shapes, bird) {
  const background = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#fff"/>${shapes}</svg>`;
  const input = await sharp(logo, { density: 300 }).resize({ width: bird.width }).png().toBuffer();
  const rgb = await sharp(Buffer.from(background)).composite([{ input, left: bird.left, top: bird.top }]).removeAlpha().raw().toBuffer();
  writeFileSync(here(name), bmp(rgb, width, height));
}

await draw('banner.bmp', 493, 58, `<rect y="55" width="493" height="3" fill="${ACCENT}"/>`, { width: 60, left: 419, top: 8 });
await draw('dialog.bmp', 493, 312, `<rect width="164" height="312" fill="${PANEL}"/><rect x="161" width="3" height="312" fill="${ACCENT}"/>`, {
  width: 124,
  left: 18,
  top: 110,
});

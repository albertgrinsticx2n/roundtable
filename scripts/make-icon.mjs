import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const buildDir = path.resolve(__dirname, '../build');
fs.mkdirSync(buildDir, { recursive: true });

// Draw a crisp 256x256 minimalist monochrome RoundTable icon (dark squircle + clean white ring + 3 nodes)
const SIZE = 256;
const rgba = Buffer.alloc(SIZE * SIZE * 4, 0);

function setPixel(x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
  const idx = (y * SIZE + x) * 4;
  const srcA = a / 255;
  const dstA = rgba[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  rgba[idx] = Math.round((r * srcA + rgba[idx] * dstA * (1 - srcA)) / outA);
  rgba[idx + 1] = Math.round((g * srcA + rgba[idx + 1] * dstA * (1 - srcA)) / outA);
  rgba[idx + 2] = Math.round((b * srcA + rgba[idx + 2] * dstA * (1 - srcA)) / outA);
  rgba[idx + 3] = Math.round(outA * 255);
}

const cx = SIZE / 2;
const cy = SIZE / 2;
const pad = 16;
const radius = 52;

// Rounded dark background + subtle border
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    const qx = Math.abs(x - cx) - (SIZE / 2 - pad - radius);
    const qy = Math.abs(y - cy) - (SIZE / 2 - pad - radius);
    const dist =
      Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
    if (dist <= 0.5) {
      const aa = Math.max(0, Math.min(1, 0.5 - dist));
      const isBorder = dist > -3.5;
      const col = isBorder ? 48 : 22;
      setPixel(x, y, col, col, col + 2, Math.round(aa * 255));
    }
  }
}

// Clean central roundtable ring
const ringR = 54;
const ringHalfWidth = 7;
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    const d = Math.abs(Math.hypot(x - cx, y - cy) - ringR);
    if (d <= ringHalfWidth + 1) {
      const aa = Math.max(0, Math.min(1, ringHalfWidth + 0.5 - d));
      setPixel(x, y, 236, 236, 239, Math.round(aa * 255));
    }
  }
}

// 3 minimalist seat dots around the ring (120 degrees apart)
const seatAngles = [-Math.PI / 2, Math.PI / 6, (5 * Math.PI) / 6];
for (const angle of seatAngles) {
  const sx = cx + Math.cos(angle) * ringR;
  const sy = cy + Math.sin(angle) * ringR;
  for (let y = Math.floor(sy - 20); y <= Math.ceil(sy + 20); y++) {
    for (let x = Math.floor(sx - 20); x <= Math.ceil(sx + 20); x++) {
      const d = Math.hypot(x - sx, y - sy);
      if (d <= 15.5) {
        const aa = Math.max(0, Math.min(1, 15.5 - d));
        setPixel(x, y, 22, 22, 24, Math.round(aa * 255));
      }
      if (d <= 10.5) {
        const aa = Math.max(0, Math.min(1, 10.5 - d));
        setPixel(x, y, 244, 244, 246, Math.round(aa * 255));
      }
    }
  }
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, pixels) {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0;
    pixels.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const pngBuf = encodePng(SIZE, SIZE, rgba);
fs.writeFileSync(path.join(buildDir, 'icon.png'), pngBuf);

// Wrap 256x256 PNG inside a valid Windows ICO container
const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0); // reserved
icoHeader.writeUInt16LE(1, 2); // ICO type
icoHeader.writeUInt16LE(1, 4); // 1 image

const icoEntry = Buffer.alloc(16);
icoEntry[0] = 0; // 256px
icoEntry[1] = 0; // 256px
icoEntry[2] = 0; // palette
icoEntry[3] = 0;
icoEntry.writeUInt16LE(1, 4); // planes
icoEntry.writeUInt16LE(32, 6); // bpp
icoEntry.writeUInt32LE(pngBuf.length, 8);
icoEntry.writeUInt32LE(22, 12); // offset (6 + 16)

fs.writeFileSync(path.join(buildDir, 'icon.ico'), Buffer.concat([icoHeader, icoEntry, pngBuf]));
console.log('[make-icon] Generated build/icon.png and build/icon.ico');

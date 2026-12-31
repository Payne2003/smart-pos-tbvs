import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Generates a crisp custom SMART POS brand icon (blue #0866E8 rounded square + white geometric droplet/grid mark)
// as both build/icon.png (256x256) and build/icon.ico (multi-res 16/32/48/256) with zero external tools.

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

function encodePNG(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function drawIconRGBA(size) {
  const buf = Buffer.alloc(size * size * 4);
  const r = size * 0.22;
  const cx = size / 2;
  const cy = size / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const nx = x + 0.5;
      const ny = y + 0.5;

      // Signed distance to rounded rect [padding..size-padding]
      const pad = size * 0.04;
      const half = size / 2 - pad;
      const qx = Math.abs(nx - cx) - (half - r);
      const qy = Math.abs(ny - cy) - (half - r);
      const dist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;

      if (dist > 0.7) {
        buf[idx + 3] = 0;
        continue;
      }

      const edgeAlpha = dist < -0.7 ? 1 : Math.max(0, Math.min(1, 0.5 - dist / 1.4));
      // Subtle vertical blue shift from #0866E8 to #0849B5
      const t = ny / size;
      let R = Math.round(8 * (1 - t) + 8 * t);
      let G = Math.round(102 * (1 - t) + 73 * t);
      let B = Math.round(232 * (1 - t) + 181 * t);

      // Draw crisp white geometric mark: water droplet + POS bar accent
      const ux = (nx - cx) / size; // -0.5 .. 0.5
      const uy = (ny - cy) / size;

      // Droplet silhouette (sanitary ware / clean water symbol) centered slightly left-up
      const dx = ux;
      const dy = uy - 0.06;
      let inMark = false;
      // Lower circle of droplet
      if (dy >= -0.02 && Math.hypot(dx, dy - 0.04) <= 0.21) {
        inMark = true;
      }
      // Upper tapered cone of droplet
      if (dy < 0.04 && dy >= -0.34) {
        const frac = (dy + 0.34) / 0.38; // 0 at tip, 1 at join
        const maxHalfW = 0.21 * Math.pow(frac, 0.92);
        if (Math.abs(dx) <= maxHalfW) {
          inMark = true;
        }
      }
      // Inner cutout arc (modern S-curve/highlight inside droplet)
      if (inMark && Math.hypot(dx - 0.055, dy - 0.05) <= 0.095) {
        inMark = false;
      }
      // Crisp POS check / register underline at bottom
      if (uy >= 0.31 && uy <= 0.365 && Math.abs(ux) <= 0.24) {
        inMark = true;
      }

      if (inMark) {
        R = 255;
        G = 255;
        B = 255;
      }

      buf[idx] = R;
      buf[idx + 1] = G;
      buf[idx + 2] = B;
      buf[idx + 3] = Math.round(edgeAlpha * 255);
    }
  }
  return buf;
}

function createICO(pngBuffers, sizes) {
  const count = pngBuffers.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // ICO
  header.writeUInt16LE(count, 4);

  const entries = [];
  let offset = 6 + count * 16;
  for (let i = 0; i < count; i++) {
    const entry = Buffer.alloc(16);
    const sz = sizes[i];
    entry[0] = sz >= 256 ? 0 : sz;
    entry[1] = sz >= 256 ? 0 : sz;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(pngBuffers[i].length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += pngBuffers[i].length;
  }

  return Buffer.concat([header, ...entries, ...pngBuffers]);
}

fs.mkdirSync('build', { recursive: true });
const sizes = [16, 32, 48, 256];
const pngs = sizes.map((sz) => encodePNG(sz, sz, drawIconRGBA(sz)));
fs.writeFileSync(path.join('build', 'icon.png'), pngs[pngs.length - 1]);
fs.writeFileSync(path.join('build', 'icon.ico'), createICO(pngs, sizes));
console.log('[icons] Generated build/icon.png and build/icon.ico');

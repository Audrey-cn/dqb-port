// Compares two PNG screenshots: percentage of pixels whose max channel delta
// exceeds `--threshold` (default 30) and the mean absolute channel delta.
//
// Run: cd engine && node scripts/inspect-wave6e-framediff.mjs a.png b.png [threshold]

import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

function decodePng(buffer) {
  if (buffer.length < 8 || buffer.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let pos = 8;
  let width = 0; let height = 0; let colorType = 0; let bitDepth = 0; let interlace = 0;
  const idat = [];
  while (pos < buffer.length) {
    const length = buffer.readUInt32BE(pos);
    const type = buffer.toString('ascii', pos + 4, pos + 8);
    const data = buffer.subarray(pos + 8, pos + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + length;
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || interlace !== 0) {
    throw new Error(`unsupported PNG (bitDepth=${bitDepth} colorType=${colorType} interlace=${interlace})`);
  }
  const channels = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = Buffer.alloc(width * height * channels);
  const paeth = (a, b, c) => {
    const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    return pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    const prev = dst - stride;
    for (let x = 0; x < stride; x++) {
      const value = raw[src + x];
      const left = x >= channels ? pixels[dst + x - channels] : 0;
      const up = y > 0 ? pixels[prev + x] : 0;
      const upLeft = y > 0 && x >= channels ? pixels[prev + x - channels] : 0;
      let out = value;
      if (filter === 1) out = value + left;
      else if (filter === 2) out = value + up;
      else if (filter === 3) out = value + Math.floor((left + up) / 2);
      else if (filter === 4) out = value + paeth(left, up, upLeft);
      else if (filter !== 0) throw new Error(`bad PNG filter ${filter}`);
      pixels[dst + x] = out & 0xff;
    }
  }
  return { width, height, channels, pixels };
}

const [aPath, bPath, thresholdArg] = process.argv.slice(2);
if (!aPath || !bPath) throw new Error('usage: inspect-wave6e-framediff.mjs a.png b.png [threshold]');
const threshold = thresholdArg === undefined ? 30 : Number(thresholdArg);
const a = decodePng(await readFile(aPath));
const b = decodePng(await readFile(bPath));
if (a.width !== b.width || a.height !== b.height) throw new Error('screenshots differ in size');

let changed = 0;
let sum = 0;
let samples = 0;
for (let i = 0; i < a.width * a.height; i++) {
  let maxDelta = 0;
  for (let c = 0; c < 3; c++) {
    const delta = Math.abs(a.pixels[i * a.channels + c] - b.pixels[i * b.channels + c]);
    maxDelta = Math.max(maxDelta, delta);
    sum += delta;
    samples++;
  }
  if (maxDelta >= threshold) changed++;
}
const percent = (changed / (a.width * a.height)) * 100;
console.log(`size:        ${a.width}x${a.height}`);
console.log(`threshold:   >= ${threshold} levels on any RGB channel`);
console.log(`changed px:  ${changed} / ${a.width * a.height} = ${percent.toFixed(2)}%`);
console.log(`mean |delta| ${(sum / samples).toFixed(2)} levels/channel`);

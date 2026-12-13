// W15 helper: where do two PNG frames differ? Prints a changed-pixel bounding
// box + a 10-row band histogram (read-only). Reuse of the W6-E PNG decoder.
// Run: cd engine && node scripts/inspect-w15-diffbox.mjs a.png b.png [threshold]
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

function decodePng(buffer) {
  if (buffer.length < 8 || buffer.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let pos = 8; let width = 0; let height = 0; let colorType = 0; let bitDepth = 0; let interlace = 0;
  const idat = [];
  while (pos < buffer.length) {
    const length = buffer.readUInt32BE(pos);
    const type = buffer.toString('ascii', pos + 4, pos + 8);
    const data = buffer.subarray(pos + 8, pos + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      bitDepth = data[8]; colorType = data[9]; interlace = data[12];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + length;
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || interlace !== 0) throw new Error('unsupported PNG');
  const channels = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = Buffer.alloc(width * height * channels);
  const paeth = (a, b, c) => {
    const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a; return pb <= pc ? b : c;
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
if (!aPath || !bPath) throw new Error('usage: inspect-w15-diffbox.mjs a.png b.png [threshold]');
const threshold = thresholdArg === undefined ? 30 : Number(thresholdArg);
const a = decodePng(await readFile(aPath));
const b = decodePng(await readFile(bPath));
if (a.width !== b.width || a.height !== b.height) throw new Error('size mismatch');

let changed = 0;
let minX = Infinity; let maxX = -1; let minY = Infinity; let maxY = -1;
const bands = new Array(10).fill(0);
const cols = new Array(10).fill(0);
const sumA = [0, 0, 0];
const sumB = [0, 0, 0];
const sumD = [0, 0, 0];
for (let y = 0; y < a.height; y++) {
  for (let x = 0; x < a.width; x++) {
    const i = (y * a.width + x) * a.channels;
    const maxDelta = Math.max(
      Math.abs(a.pixels[i] - b.pixels[i]),
      Math.abs(a.pixels[i + 1] - b.pixels[i + 1]),
      Math.abs(a.pixels[i + 2] - b.pixels[i + 2]),
    );
    if (maxDelta >= threshold) {
      changed++;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      bands[Math.min(9, Math.floor((y / a.height) * 10))]++;
      cols[Math.min(9, Math.floor((x / a.width) * 10))]++;
      for (let c = 0; c < 3; c++) {
        sumA[c] += a.pixels[i + c];
        sumB[c] += b.pixels[i + c];
        sumD[c] += b.pixels[i + c] - a.pixels[i + c];
      }
    }
  }
}
console.log(`changed: ${changed} = ${((changed / (a.width * a.height)) * 100).toFixed(2)}%`);
console.log(`bbox: x ${minX}..${maxX}  y ${minY}..${maxY}`);
console.log(`rows(top→bottom): ${bands.join(', ')}`);
console.log(`cols(left→right): ${cols.join(', ')}`);
if (changed > 0) {
  console.log(`mean RGB A: ${sumA.map((v) => (v / changed).toFixed(2)).join(', ')}`);
  console.log(`mean RGB B: ${sumB.map((v) => (v / changed).toFixed(2)).join(', ')}`);
  console.log(`mean signed B-A: ${sumD.map((v) => (v / changed).toFixed(2)).join(', ')}`);
}

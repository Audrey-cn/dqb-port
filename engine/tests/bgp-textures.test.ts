import { gunzipSync } from 'node:zlib';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  bgPartResourceBase,
  parseBgPartTable,
  partFallbackColour,
  resolveBgPartTextureUri,
} from '../src/game/bgparts';

const REAL = join(process.cwd(), 'public', 'assets', 'real');
const hasBgp = existsSync(join(REAL, 'bgp', 'index.json'));

describe('BGParts glTF resource resolution', () => {
  it('puts the loader base in the GLB directory', () => {
    expect(bgPartResourceBase('/assets/', 'real/bgp/69.glb')).toBe('/assets/real/bgp/');
    expect(bgPartResourceBase('/assets', 'real/bgp/69.glb')).toBe('/assets/real/bgp/');
    expect(bgPartResourceBase('/assets/', '/real/bgp/69.glb')).toBe('/assets//real/bgp/');
    expect(bgPartResourceBase('/assets/', 'real/bgp/textures/x.png')).toBe('/assets/real/bgp/textures/');
  });

  it('resolves the relative texture URI the art export uses', () => {
    const base = bgPartResourceBase('/assets/', 'real/bgp/69.glb');
    expect(resolveBgPartTextureUri(base, 'textures/0123456789abcdef.png'))
      .toBe('/assets/real/bgp/textures/0123456789abcdef.png');
    // Already-absolute forms are passed through (three's LoaderUtils rule).
    expect(resolveBgPartTextureUri(base, 'data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(resolveBgPartTextureUri(base, 'https://example.test/x.png')).toBe('https://example.test/x.png');
    expect(resolveBgPartTextureUri(base, '//cdn.test/x.png')).toBe('//cdn.test/x.png');
    // Trailing slash is added when the caller passes a bare directory.
    expect(resolveBgPartTextureUri('/a/b', 'textures/x.png')).toBe('/a/b/textures/x.png');
  });

  it('gives a missing part a deterministic, non-white fallback colour', () => {
    expect(partFallbackColour(9)).toBe(partFallbackColour(9));
    expect(partFallbackColour(9)).not.toBe(partFallbackColour(10));
    expect(partFallbackColour(9)).not.toBe(0xffffff);
    expect(partFallbackColour(9)).toBeGreaterThanOrEqual(0);
    expect(partFallbackColour(9)).toBeLessThanOrEqual(0xffffff);
  });
});

function glbImages(buffer: Buffer): string[] {
  let offset = 12;
  while (offset < buffer.length) {
    const length = buffer.readUInt32LE(offset);
    const type = buffer.readUInt32LE(offset + 4);
    const data = offset + 8;
    if (type === 0x4e4f534a) {
      const json = JSON.parse(new TextDecoder().decode(buffer.subarray(data, data + length))) as {
        images?: { uri?: string }[];
      };
      return (json.images ?? []).map((image) => image.uri ?? '').filter((uri) => uri.length > 0);
    }
    offset += 8 + length;
  }
  return [];
}

describe.skipIf(!hasBgp)('synced BGParts textures', () => {
  const table = parseBgPartTable(JSON.parse(readFileSync(join(REAL, 'bgp', 'index.json'), 'utf8')));
  const textureIndex = JSON.parse(readFileSync(join(REAL, 'bgp', 'textures', 'index.json'), 'utf8')) as {
    count: number; bytes: number; textures: { uri: string; bytes: number }[];
  };

  it('carries the exported material counts and texture flag', () => {
    const door = table.get(69)!;
    expect(door.textured).toBe(true);
    expect(door.materials).toBeGreaterThan(0);
    expect(door.primitives).toBeGreaterThan(0);
    // W8-PACK: 54 shipped parts (most textured); the wave-6 catalogue was 146.
    expect(table.all().filter((part) => part.textured).length).toBeGreaterThan(40);
  });

  it('copied the transitive texture set, not all source PNGs', () => {
    expect(textureIndex.count).toBeGreaterThan(100);
    expect(textureIndex.count).toBeLessThanOrEqual(571);
    expect(textureIndex.bytes).toBeGreaterThan(0);
    for (const entry of textureIndex.textures) {
      expect(existsSync(join(REAL, 'bgp', entry.uri)), entry.uri).toBe(true);
    }
  });

  it('every image URI referenced by a curated GLB exists under real/bgp', () => {
    for (const part of table.all()) {
      const glb = gunzipSync(readFileSync(join(process.cwd(), 'public', 'assets', part.glb)));
      for (const uri of glbImages(glb)) {
        expect(uri.startsWith('textures/'), `${part.key}: ${uri}`).toBe(true);
        expect(existsSync(join(REAL, 'bgp', uri)), `${part.key}: ${uri}`).toBe(true);
      }
    }
  });

  it('resolves to a same-origin URL for the runtime loader', () => {
    const first = table.all().find((part) => part.textured)!;
    const glb = gunzipSync(readFileSync(join(process.cwd(), 'public', 'assets', first.glb)));
    const uri = glbImages(glb)[0];
    const url = resolveBgPartTextureUri(bgPartResourceBase('/assets/', first.glb), uri);
    expect(url.startsWith('/assets/real/bgp/textures/')).toBe(true);
  });
});

import {
  ClampToEdgeWrapping,
  NearestFilter,
  SRGBColorSpace,
  Texture,
} from 'three/webgpu';

/**
 * Decodes a PNG/JPEG into a Texture via ImageBitmap.
 *
 * imageOrientation "flipY" pre-flips the bitmap (three ignores Texture.flipY
 * for ImageBitmaps, see src/loaders/ImageBitmapLoader.js), which gives the
 * same v=0-at-bottom orientation as a classic TextureLoader upload. Nearest
 * filtering and no mipmaps keep the atlas crisp for pixel-art tiles.
 */
export async function decodeTexture(bytes: Uint8Array, path: string): Promise<Texture> {
  if (typeof createImageBitmap !== 'function') {
    throw new Error(`Cannot decode texture "${path}": createImageBitmap is unavailable`);
  }

  const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]), {
    imageOrientation: 'flipY',
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'none',
  });

  const texture = new Texture(bitmap);
  texture.name = path;
  texture.colorSpace = SRGBColorSpace;
  texture.magFilter = NearestFilter;
  texture.minFilter = NearestFilter;
  texture.generateMipmaps = false;
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.flipY = false;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Video asset loading. Videos are not buffered into JS: we hand the browser a
 * blob URL and an HTMLVideoElement, which keeps memory bounded for large files.
 */
export function decodeVideo(bytes: Uint8Array, path: string): HTMLVideoElement {
  const mime = mimeFor(path);
  const blob = new Blob([new Uint8Array(bytes)], mime ? { type: mime } : undefined);
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.src = url;
  video.preload = 'auto';
  video.playsInline = true;
  video.addEventListener(
    'loadeddata',
    () => {
      // After the first frame is decoded, the blob URL is no longer needed by
      // the element for normal playback.
      URL.revokeObjectURL(url);
    },
    { once: true },
  );
  return video;
}

function mimeFor(path: string): string | undefined {
  const lower = path.toLowerCase();
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.ogv')) return 'video/ogg';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  return undefined;
}

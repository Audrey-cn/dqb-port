/**
 * Audio decoding through decodeAudioData (no SharedArrayBuffer, so no
 * cross-origin isolation requirement). The AudioContext is created lazily:
 * browsers may start it suspended until a user gesture, but decodeAudioData
 * works while suspended.
 */
let context: AudioContext | null = null;

export function getAudioContext(): AudioContext {
  if (context === null) context = new AudioContext();
  return context;
}

export async function decodeAudio(bytes: Uint8Array, path: string): Promise<AudioBuffer> {
  const copy = bytes.slice().buffer as ArrayBuffer;
  try {
    return await getAudioContext().decodeAudioData(copy);
  } catch (error) {
    throw new Error(`Cannot decode audio "${path}": ${(error as Error).message}`);
  }
}

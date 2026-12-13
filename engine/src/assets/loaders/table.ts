const decoder = new TextDecoder('utf-8');

/** Decodes a JSON table and rejects with the asset URL context. */
export async function decodeTable(bytes: Uint8Array, path: string): Promise<unknown> {
  try {
    // Some static hosts also decode .gz via HTTP Content-Encoding.
    if (bytes[0] === 31 && bytes[1] === 139) {
      const body = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new DecompressionStream('gzip'));
      return await new Response(body).json();
    }
    return JSON.parse(decoder.decode(bytes));
  } catch (error) {
    throw new Error(`Invalid JSON table "${path}": ${(error as Error).message}`);
  }
}

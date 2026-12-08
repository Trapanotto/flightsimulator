// Gzip handling. Browsers transparently decode `Content-Encoding: gzip`; some paths (CDN/shard, cached or
// saved files) deliver the raw gzip body. `maybeGunzip` accepts both.

export function isGzip(b: Uint8Array): boolean {
  return b.length > 2 && b[0] === 0x1f && b[1] === 0x8b;
}

export async function gunzip(b: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('gzip');
  const stream = new Blob([b as BlobPart]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Returns raw protobuf bytes whether or not `b` is still gzip-compressed. */
export async function maybeGunzip(b: Uint8Array): Promise<Uint8Array> {
  return isGzip(b) ? gunzip(b) : b;
}

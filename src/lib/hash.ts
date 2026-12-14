/** SHA-256 of a Blob/File as lowercase hex. Used for duplicate detection. */
export async function sha256Hex(data: Blob | ArrayBuffer | string): Promise<string> {
  let buffer: ArrayBuffer;
  if (typeof data === 'string') buffer = new TextEncoder().encode(data).buffer as ArrayBuffer;
  else if (data instanceof ArrayBuffer) buffer = data;
  else buffer = await data.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

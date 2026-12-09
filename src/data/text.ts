/** UTF-8 bytes (BOM removed). UTF-16 (with BOM) is decoded; other invalid UTF-8 is read as Windows-1252. */
export function toUtf8(bytes: Uint8Array): Uint8Array {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextEncoder().encode(new TextDecoder('utf-16le').decode(bytes.subarray(2)));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextEncoder().encode(new TextDecoder('utf-16be').decode(bytes.subarray(2)));
  }
  const hasBom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const body = hasBom ? bytes.subarray(3) : bytes;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(body);
    return body;
  } catch {
    return new TextEncoder().encode(new TextDecoder('windows-1252').decode(body));
  }
}

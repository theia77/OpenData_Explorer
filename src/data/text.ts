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

/**
 * The bytes with every line end outside double quotes (CRLF, or CR alone) as LF, which every CSV reader accepts.
 * Files mixing the two (a header ending CRLF, rows ending CR) are refused by DuckDB's strict parser. Line breaks
 * inside quoted cells are data and stay as they are. Returns `bytes` itself when nothing needs changing.
 */
export function normaliseLineEnds(bytes: Uint8Array): Uint8Array {
  let quoted = false;
  let first = -1;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0x22) quoted = !quoted;
    else if (b === 0x0d && !quoted) {
      first = i;
      break;
    }
  }
  if (first < 0) return bytes;
  // A line end outside quotes was found: rewrite the whole file.
  const out = new Uint8Array(bytes.length);
  let n = 0;
  quoted = false;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0x22) quoted = !quoted;
    if (b === 0x0d && !quoted) {
      out[n++] = 0x0a;
      if (bytes[i + 1] === 0x0a) i++;
    } else out[n++] = b;
  }
  return out.slice(0, n);
}

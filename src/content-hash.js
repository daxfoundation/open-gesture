// SHA-256 of a text, as hex. Used to give a gesture pack a name that comes from its content.

function toHex(buf) {
  const b = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, '0');
  return s;
}

export async function sha256Hex(bytes) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) throw new Error('content hashing needs WebCrypto (globalThis.crypto.subtle)');
  return toHex(await subtle.digest('SHA-256', bytes));
}

// contentSha256(text) -> SHA-256 hex of the exact stored JSON bytes (UTF-8). The one content-hash truth.
export async function contentSha256(text) {
  return sha256Hex(new TextEncoder().encode(text));
}

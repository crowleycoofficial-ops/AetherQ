/**
 * Calcul cryptographique SHA-256 multi-environnement (Navigateur WebCrypto & Node.js).
 */

export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const cleanCopy = new Uint8Array(bytes.byteLength);
  cleanCopy.set(bytes);

  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', cleanCopy.buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  // Repli Node.js si subtle n'est pas exposé
  const nodeCrypto = await import('node:crypto');
  return nodeCrypto.createHash('sha256').update(cleanCopy).digest('hex');
}

export function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

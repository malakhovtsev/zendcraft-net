import { createPublicKey, verify } from 'node:crypto';

// Discord signs every interaction with the application's Ed25519 key:
// signature = sign(timestamp + raw body). Anything else is rejected.
export function isFromDiscord(publicKeyHex: string, signatureHex: string, timestamp: string, body: string): boolean {
  if (!/^[0-9a-f]{128}$/i.test(signatureHex) || !timestamp) return false;
  try {
    const key = createPublicKey({
      key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(publicKeyHex, 'hex').toString('base64url') },
      format: 'jwk',
    });
    return verify(null, Buffer.from(timestamp + body), key, Buffer.from(signatureHex, 'hex'));
  } catch {
    return false;
  }
}

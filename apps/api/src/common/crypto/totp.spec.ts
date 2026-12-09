import { base32Decode, base32Encode, hotp, totp, verifyTotp } from './totp.js';
import { decrypt, encrypt } from './crypto.js';
import { randomBytes } from 'node:crypto';

// RFC 4226 / RFC 6238 test secret "12345678901234567890"
const RFC_SECRET = Buffer.from('12345678901234567890');
const RFC_SECRET_B32 = base32Encode(RFC_SECRET);

describe('TOTP', () => {
  it('round-trips base32', () => {
    expect(base32Decode(RFC_SECRET_B32).equals(RFC_SECRET)).toBe(true);
    expect(RFC_SECRET_B32).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  });

  it('matches RFC 4226 HOTP vectors', () => {
    expect(hotp(RFC_SECRET, 0)).toBe('755224');
    expect(hotp(RFC_SECRET, 9)).toBe('520489');
  });

  it('matches RFC 6238 TOTP vector (T=59s → 94287082, 6 digits = 287082)', () => {
    expect(totp(RFC_SECRET_B32, 59_000)).toBe('287082');
  });

  it('verifies within the drift window only', () => {
    const now = 1_700_000_000_000;
    const code = totp(RFC_SECRET_B32, now);
    expect(verifyTotp(RFC_SECRET_B32, code, now + 30_000)).toBe(true);
    expect(verifyTotp(RFC_SECRET_B32, code, now + 90_000)).toBe(false);
    expect(verifyTotp(RFC_SECRET_B32, 'abcdef', now)).toBe(false);
  });
});

describe('AES-GCM', () => {
  it('encrypts and detects tampering', () => {
    const key = randomBytes(32);
    const enc = encrypt('secret', key);
    expect(decrypt(enc, key)).toBe('secret');
    const tampered = Buffer.from(enc, 'base64');
    tampered[tampered.length - 1]! ^= 1;
    expect(() => decrypt(tampered.toString('base64'), key)).toThrow();
  });
});

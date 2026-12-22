import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';

export const newToken = () => randomBytes(32).toString('base64url');
export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export const newCode = () => String(randomInt(0, 100_000)).padStart(5, '0');
// Short codes are brute-forceable from a plain hash, so they are keyed with the app secret.
export const hashCode = (secret: string, mobile: string, value: string) =>
  createHmac('sha256', secret).update(`${mobile}:${value}`).digest('hex');

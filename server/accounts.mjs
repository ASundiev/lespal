import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const deriveKey = promisify(scrypt);
const settings = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

export const normalizeEmail = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
export const isEmail = email => email.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email);
export const isPasswordHash = value => typeof value === 'string' && /^[a-f0-9]{32}:[a-f0-9]{64}$/.test(value);

export async function hashPassword(password) {
    const salt = randomBytes(16).toString('hex');
    const key = await deriveKey(password, salt, 32, settings);
    return `${salt}:${key.toString('hex')}`;
}

export async function verifyPassword(password, hash) {
    const [salt, expected] = hash.split(':');
    const key = await deriveKey(password, salt, 32, settings);
    return timingSafeEqual(key, Buffer.from(expected, 'hex'));
}

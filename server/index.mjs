import { accessSync, chmodSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isEmail, isPasswordHash, normalizeEmail } from './accounts.mjs';
import { createApp } from './app.mjs';
import { openStore } from './store.mjs';

process.umask(0o077);
const origin = new URL(process.env.LESPAL_ORIGIN ?? 'http://localhost:4173');
if (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && origin.hostname === 'localhost')) {
    throw new Error('LESPAL_ORIGIN must use HTTPS, except for localhost.');
}
const dbPath = resolve(process.env.LESPAL_DB ?? 'private/lespal.sqlite');
const accountPath = resolve(process.env.LESPAL_ACCOUNTS ?? 'private/accounts.json');
const entries = Object.entries(JSON.parse(readFileSync(accountPath, 'utf8')));
const accounts = new Map(entries.map(([email, hash]) => [normalizeEmail(email), hash]));
if (accounts.size !== 2 || entries.length !== 2
    || [...accounts].some(([email, hash]) => !isEmail(email) || !isPasswordHash(hash))) {
    throw new Error('Configure two distinct Lespal accounts before starting the server.');
}
mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
const store = openStore(dbPath);
chmodSync(dbPath, 0o600);
const dist = resolve('dist', 'pilot');
accessSync(join(dist, 'index.html'));
const port = Number(process.env.LESPAL_PORT ?? 4173);
const app = createApp({ store, accounts, origin: origin.origin, dist });
app.listen(port, '127.0.0.1', () => console.log(`Lespal listening on 127.0.0.1:${port} for ${origin.origin}`));

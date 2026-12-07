import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { HttpError, isId } from './store.mjs';
import { normalizeEmail, verifyPassword } from './accounts.mjs';

const sessionMs = 14 * 86400_000;
const loginWindowMs = 10 * 60_000;
const maxBodyBytes = 512_000;
const probePayload = randomBytes(32768).toString('base64');
const mimeTypes = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
};

async function readJson(req) {
    if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
        throw new HttpError(415, 'Expected a JSON request.');
    }
    if (Number(req.headers['content-length']) > maxBodyBytes) throw new HttpError(413, 'This entry is too large.');
    let received = 0;
    const chunks = [];
    // Let the caller return a 413 before closing an oversized request.
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        received += chunk.length;
        if (received > maxBodyBytes) {
            req.resume();
            throw new HttpError(413, 'This entry is too large.');
        }
        chunks.push(chunk);
    }
    try {
        const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error();
        return data;
    } catch {
        throw new HttpError(400, 'Invalid JSON request.');
    }
}

function json(res, status, value) {
    const body = Buffer.from(JSON.stringify(value));
    res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
    });
    res.end(body);
}

function getToken(req, cookieName) {
    const cookie = req.headers.cookie?.split(';').map(value => value.trim())
        .find(value => value.startsWith(`${cookieName}=`));
    const token = cookie?.slice(cookieName.length + 1);
    return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : '';
}

export function createApp({ store, accounts, origin, dist }) {
    const tls = origin.startsWith('https:');
    const cookieName = tls ? '__Host-lespal_session' : 'lespal_session';
    const cookieAttributes = `Path=/; HttpOnly; SameSite=Strict${tls ? '; Secure' : ''}`;
    const fallbackHash = accounts.values().next().value;
    const loginAttempts = new Map();
    let loginWindowStarted = 0;
    let activeVerifications = 0;

    async function login(req, res) {
        const { email, password } = await readJson(req);
        const account = normalizeEmail(email);
        if (typeof password !== 'string' || password.length > 256 || account.length > 254) {
            throw new HttpError(400, 'Enter a valid email and password.');
        }
        if (Date.now() - loginWindowStarted >= loginWindowMs) {
            loginAttempts.clear();
            loginWindowStarted = Date.now();
        }
        // Production binds to loopback behind Caddy, which sets this header.
        const ip = tls ? req.headers['x-forwarded-for'] ?? req.socket.remoteAddress : req.socket.remoteAddress;
        const attempts = loginAttempts.get(ip) ?? 0;
        if (attempts >= 12 || activeVerifications >= 2) {
            res.setHeader('Retry-After', attempts >= 12 ? '600' : '2');
            throw new HttpError(429, 'Too many sign-in attempts. Wait a moment and try again.');
        }
        if (loginAttempts.size >= 1000) loginAttempts.delete(loginAttempts.keys().next().value);
        loginAttempts.set(ip, attempts + 1);
        activeVerifications++;
        let verified;
        try {
            verified = await verifyPassword(password, accounts.get(account) ?? fallbackHash);
        } finally {
            activeVerifications--;
        }
        if (!verified || !accounts.has(account)) throw new HttpError(401, 'That email or password is incorrect.');
        const oldToken = getToken(req, cookieName);
        if (oldToken) store.revokeSession(oldToken);
        const token = randomBytes(32).toString('base64url');
        store.addSession(token, account, Date.now() + sessionMs);
        res.setHeader('Set-Cookie', `${cookieName}=${token}; ${cookieAttributes}; Max-Age=${sessionMs / 1000}`);
        json(res, 200, { user: { email: account } });
    }

    async function api(req, res, pathname) {
        const { method } = req;
        if (method !== 'GET' && req.headers.origin !== origin) {
            throw new HttpError(403, 'Open Lespal directly to use this action.');
        }
        if (method === 'GET' && pathname === '/api/health') {
            store.db.prepare('SELECT id FROM records LIMIT 1').get();
            return json(res, 200, { status: 'ok', probe: probePayload });
        }
        if (method === 'POST' && pathname === '/api/login') return login(req, res);
        const token = getToken(req, cookieName);
        const session = store.getSession(token);
        const user = session && accounts.has(session.email) ? session : null;
        if (method === 'GET' && pathname === '/api/session') return json(res, 200, { user });
        if (method === 'POST' && pathname === '/api/logout') {
            if (token) store.revokeSession(token);
            res.setHeader('Set-Cookie', `${cookieName}=; ${cookieAttributes}; Max-Age=0`);
            return json(res, 200, { user: null });
        }
        if (!user) throw new HttpError(401, 'Your session expired. Sign in again.');
        const route = /^\/api\/(songs|lessons)(?:\/([^/]+))?$/.exec(pathname);
        if (!route) throw new HttpError(404, 'This Lespal endpoint does not exist.');
        const [, collection, id = null] = route;
        if (!id && method === 'GET') {
            const rows = store.list(collection);
            if (collection === 'lessons') rows.sort((a, b) => b.date.localeCompare(a.date));
            return json(res, 200, rows);
        }
        if ((!id && method === 'POST') || (isId(id) && ['PATCH', 'DELETE'].includes(method))) {
            const result = store.mutate(user.email, req.headers['idempotency-key'], method, collection, id, await readJson(req));
            if (result.replayed) res.setHeader('Idempotency-Replayed', 'true');
            return json(res, result.status, result.value);
        }
        throw new HttpError(405, 'This action is unavailable.');
    }

    return createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, async (req, res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('Content-Security-Policy', [
            "default-src 'self'",
            "base-uri 'none'",
            "frame-ancestors 'none'",
            "form-action 'self'",
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: http: https:",
            "frame-src https://www.youtube.com https://www.youtube-nocookie.com",
            "connect-src 'self' https://itunes.apple.com",
        ].join('; '));
        if (tls) res.setHeader('Strict-Transport-Security', 'max-age=604800');
        try {
            const pathname = new URL(req.url, origin).pathname;
            if (pathname.startsWith('/api/')) return await api(req, res, pathname);
            if (!['GET', 'HEAD'].includes(req.method)) throw new HttpError(405, 'This action is unavailable.');
            if (!/^\/(?:assets\/[a-zA-Z0-9_./-]+|index\.html|(?:favicon|logo-light|logo-dark)\.svg)?$/.test(pathname)
                || pathname.includes('..')) {
                throw new HttpError(404, 'This file does not exist.');
            }
            const file = join(dist, pathname === '/' ? 'index.html' : pathname.slice(1));
            const info = await stat(file).catch(() => null);
            if (!info?.isFile()) throw new HttpError(404, 'This file does not exist.');
            res.writeHead(200, {
                'Content-Type': mimeTypes[extname(file)] ?? 'application/octet-stream',
                'Content-Length': info.size,
                'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
            });
            if (req.method === 'HEAD') return res.end();
            const stream = createReadStream(file);
            stream.on('error', error => res.destroy(error));
            res.on('close', () => stream.destroy());
            stream.pipe(res);
        } catch (error) {
            if (res.headersSent) return res.destroy(error);
            if (error instanceof HttpError) return json(res, error.status, { error: error.message });
            console.error('Lespal request failed:', error.code ?? error.name);
            return json(res, 500, { error: 'Lespal could not finish that request. Try again.' });
        }
    });
}

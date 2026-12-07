import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';

export const collections = {
    songs: ['title', 'artist', 'status', 'tabs_link', 'video_link', 'recording_link', 'artwork_url', 'notes'],
    lessons: ['date', 'notes', 'topics', 'link', 'audio_url', 'remaining_lessons'],
};

export class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

export const isId = value => typeof value === 'string'
    && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);

const digest = value => createHash('sha256').update(value).digest('hex');
const songIds = lesson => (lesson.topics ?? '').split(',').map(id => id.trim()).filter(Boolean);

function changesFor(collection, body) {
    const changes = {};
    for (const field of collections[collection]) {
        const value = body[field];
        if (value === undefined) continue;
        if (field === 'remaining_lessons' && Number.isSafeInteger(value)) {
            changes[field] = String(value);
        } else if (value === null || typeof value === 'string') {
            changes[field] = value;
        } else {
            throw new HttpError(400, `Invalid value for ${field}.`);
        }
    }
    return changes;
}

function validateRow(collection, row) {
    if (collection === 'songs') {
        if (!row.title?.trim()) throw new HttpError(400, 'Enter a song title.');
        if (row.status != null && !['rehearsing', 'want', 'studied', 'recorded'].includes(row.status)) {
            throw new HttpError(400, 'Choose a valid song status.');
        }
        return;
    }
    const time = Date.parse(row.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !Number.isFinite(time)
        || new Date(time).toISOString().slice(0, 10) !== row.date) {
        throw new HttpError(400, 'Enter a valid lesson date.');
    }
}

export function openStore(filename) {
    const db = new DatabaseSync(filename);
    db.exec(`
        PRAGMA busy_timeout = 5000;
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = FULL;
        CREATE TABLE IF NOT EXISTS records (
            collection TEXT NOT NULL CHECK (collection IN ('songs', 'lessons')),
            id TEXT NOT NULL,
            data TEXT NOT NULL CHECK (json_valid(data)),
            PRIMARY KEY (collection, id)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS requests (
            account TEXT NOT NULL,
            id TEXT NOT NULL,
            fingerprint TEXT NOT NULL,
            response TEXT NOT NULL,
            created INTEGER NOT NULL,
            PRIMARY KEY (account, id)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS sessions (
            token_hash TEXT PRIMARY KEY,
            email TEXT NOT NULL,
            expires INTEGER NOT NULL
        ) STRICT;
    `);
    const read = db.prepare('SELECT data FROM records WHERE collection = ? AND id = ?');
    const all = db.prepare('SELECT data FROM records WHERE collection = ? ORDER BY id');
    const insert = db.prepare('INSERT INTO records VALUES (?, ?, ?)');
    const update = db.prepare('UPDATE records SET data = ? WHERE collection = ? AND id = ?');
    const remove = db.prepare('DELETE FROM records WHERE collection = ? AND id = ?');
    const get = (collection, id) => JSON.parse(read.get(collection, id)?.data ?? 'null');
    const list = collection => all.all(collection).map(({ data }) => JSON.parse(data));
    const request = db.prepare('SELECT fingerprint, response FROM requests WHERE account = ? AND id = ?');
    const recordRequest = db.prepare('INSERT INTO requests VALUES (?, ?, ?, ?, ?)');
    const purgeRequests = db.prepare('DELETE FROM requests WHERE created < ?');
    const session = db.prepare('SELECT email FROM sessions WHERE token_hash = ? AND expires > ?');
    const insertSession = db.prepare('INSERT INTO sessions VALUES (?, ?, ?)');
    const removeSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
    const removeAccountSessions = db.prepare('DELETE FROM sessions WHERE email = ?');
    const purgeSessions = db.prepare('DELETE FROM sessions WHERE expires <= ?');

    function transaction(work) {
        db.exec('BEGIN IMMEDIATE');
        try {
            const result = work();
            db.exec('COMMIT');
            return result;
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
    }

    function mutate(account, key, method, collection, id, payload) {
        if (!isId(key)) throw new HttpError(400, 'Missing save request ID.');
        const fingerprint = digest(JSON.stringify([method, collection, id, payload]));
        return transaction(() => {
            const previousRequest = request.get(account, key);
            if (previousRequest) {
                if (previousRequest.fingerprint !== fingerprint) {
                    throw new HttpError(409, 'This save request has already been used. Reopen the editor and try again.');
                }
                return { ...JSON.parse(previousRequest.response), replayed: true };
            }
            const current = id && get(collection, id);
            if (id && !current) throw new HttpError(404, 'This item was removed. Reload the library.');
            if (current && payload.expected_updated_at !== current.updated_at) {
                throw new HttpError(409, 'This item changed on another device. Copy any unsaved text, then reopen the editor.');
            }
            const now = Date.now();
            let response;
            if (method === 'DELETE') {
                if (collection === 'songs' && list('lessons').some(lesson => songIds(lesson).includes(id))) {
                    throw new HttpError(409, 'This song is linked to a lesson. Remove its lesson links before deleting it.');
                }
                remove.run(collection, id);
                response = { status: 200, value: { id } };
            } else {
                const updatedAt = new Date(Math.max(now, (Date.parse(current?.updated_at) || 0) + 1)).toISOString();
                const row = {
                    ...current,
                    ...changesFor(collection, payload),
                    id: id ?? randomUUID(),
                    created_at: current ? current.created_at : updatedAt,
                    updated_at: updatedAt,
                };
                validateRow(collection, row);
                if (collection === 'lessons' && songIds(row).some(songId => (
                    !songIds(current ?? {}).includes(songId) && !get('songs', songId)
                ))) {
                    throw new HttpError(409, 'A selected song was removed. Reopen the lesson and choose again.');
                }
                if (current) update.run(JSON.stringify(row), collection, row.id);
                else insert.run(collection, row.id, JSON.stringify(row));
                response = { status: current ? 200 : 201, value: row };
            }
            purgeRequests.run(now - 7 * 86400_000);
            recordRequest.run(account, key, fingerprint, JSON.stringify(response), now);
            return response;
        });
    }

    function importSnapshot(snapshot) {
        const names = Object.keys(collections);
        if (!names.every(name => Array.isArray(snapshot?.[name]))) {
            throw new Error('Expected a snapshot containing songs and lessons arrays.');
        }
        return transaction(() => {
            if (names.some(name => all.get(name))) throw new Error('Import requires an empty library.');
            for (const name of names) {
                for (const item of snapshot[name]) {
                    if (!isId(item?.id)) throw new Error(`Invalid row ID in ${name}.`);
                    const row = {
                        ...changesFor(name, item),
                        id: item.id,
                        created_at: item.created_at ?? null,
                        updated_at: item.updated_at ?? null,
                    };
                    for (const field of ['created_at', 'updated_at']) {
                        if (row[field] !== null && (typeof row[field] !== 'string' || !Number.isFinite(Date.parse(row[field])))) {
                            throw new Error(`Invalid ${field} in ${name}.`);
                        }
                    }
                    // Match the source schema, which allows historical blank song titles.
                    if (name === 'lessons') validateRow(name, row);
                    else if (typeof row.title !== 'string') throw new Error('Imported song title must be text.');
                    insert.run(name, row.id, JSON.stringify(row));
                }
            }
            const songs = new Set(snapshot.songs.map(row => row.id));
            const missingSongLinks = snapshot.lessons.flatMap(songIds).filter(id => !songs.has(id)).length;
            return { songs: snapshot.songs.length, lessons: snapshot.lessons.length, missingSongLinks };
        });
    }

    return {
        db,
        list,
        mutate,
        importSnapshot,
        getSession: token => token ? session.get(digest(token), Date.now()) : undefined,
        addSession(token, email, expires) {
            purgeSessions.run(Date.now());
            insertSession.run(digest(token), email, expires);
        },
        revokeSession: token => removeSession.run(digest(token)),
        revokeAccountSessions: email => removeAccountSessions.run(email),
    };
}

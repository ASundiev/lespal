import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { createApp } from '../server/app.mjs';
import { hashPassword } from '../server/accounts.mjs';
import { openStore } from '../server/store.mjs';

const directory = await mkdtemp(join(tmpdir(), 'lespal-tests-'));
const location = join(directory, 'library.sqlite');
const studentEmail = 'student@example.test';
const teacherEmail = 'teacher@example.test';
const origin = 'https://example.test';
const password = randomUUID();
const accounts = new Map([
    [studentEmail, await hashPassword(password)],
    [teacherEmail, await hashPassword(password)],
]);
let store = openStore(location);
let app;

async function start() {
    app = createApp({ store, accounts, origin, dist: directory });
    app.listen(0, '127.0.0.1');
    await once(app, 'listening');
}

async function send(method, path, payload, { cookie, key, source = origin } = {}) {
    const headers = { origin: source };
    if (cookie) headers.cookie = cookie;
    if (payload) headers['Content-Type'] = 'application/json';
    if (key) headers['Idempotency-Key'] = key;
    const response = await fetch(`http://127.0.0.1:${app.address().port}/api/${path}`, {
        method, headers, body: payload ? JSON.stringify(payload) : undefined,
    });
    const value = await response.json();
    return { response, status: response.status, value };
}

async function logIn(email) {
    const result = await send('POST', 'login', { email, password });
    assert.equal(result.status, 200);
    const cookie = result.response.headers.get('set-cookie');
    assert.match(cookie, /^__Host-lespal_session=/);
    assert.match(cookie, /HttpOnly; SameSite=Strict; Secure/);
    return cookie.split(';')[0];
}

const save = (method, path, payload, cookie, key = randomUUID()) => send(method, path, payload, { cookie, key });
const read = (path, cookie) => send('GET', path, undefined, { cookie });
const close = () => new Promise((resolve, reject) => app.close(error => error ? reject(error) : resolve()));

try {
    const importedSong = { id: randomUUID(), title: 'Imported song', status: 'recorded', updated_at: null };
    const importedLesson = { id: randomUUID(), date: '2024-02-29', topics: importedSong.id, updated_at: null };
    assert.throws(() => store.importSnapshot({ songs: [importedSong], lessons: [{ ...importedLesson, date: '2024-02-30' }] }));
    assert.deepEqual(store.list('songs'), []);
    assert.deepEqual(store.importSnapshot({ songs: [importedSong], lessons: [importedLesson] }),
        { songs: 1, lessons: 1, missingSongLinks: 0 });
    assert.throws(() => store.importSnapshot({ songs: [importedSong], lessons: [importedLesson] }), /empty library/);

    await start();
    assert.equal((await read('health')).value.probe.length, 43692);
    assert.equal((await read('lessons')).status, 401);
    assert.equal((await send('POST', 'login', { email: teacherEmail, password }, { source: 'https://elsewhere.test' })).status, 403);
    assert.equal((await send('POST', 'login', { email: 'third@example.test', password })).status, 401);
    const student = await logIn(studentEmail);
    const teacher = await logIn(teacherEmail);

    const key = randomUUID();
    const songDraft = { title: 'Test song', status: 'rehearsing' };
    const firstSong = await save('POST', 'songs', songDraft, student, key);
    assert.equal(firstSong.status, 201);
    const repeated = await save('POST', 'songs', songDraft, student, key);
    assert.equal(repeated.value.id, firstSong.value.id);
    assert.equal(repeated.response.headers.get('idempotency-replayed'), 'true');
    assert.equal((await save('POST', 'songs', { title: 'Different' }, student, key)).status, 409);
    assert.equal((await read('songs', teacher)).value.length, 2);

    const song = firstSong.value;
    const savedSong = await save('PATCH', `songs/${song.id}`, { expected_updated_at: song.updated_at, notes: 'Updated by teacher' }, teacher);
    assert.equal(savedSong.status, 200);
    assert.equal((await save('PATCH', `songs/${song.id}`, { expected_updated_at: song.updated_at, notes: 'Stale' }, student)).status, 409);
    assert.equal((await save('PATCH', `songs/${importedSong.id}`, { expected_updated_at: null, notes: 'Edited older song' }, student)).status, 200);

    const firstLesson = await save('POST', 'lessons', { date: '2026-12-05', topics: song.id, remaining_lessons: 3, notes: 'Урок' }, teacher);
    assert.equal(firstLesson.status, 201);
    const lesson = firstLesson.value;
    assert.equal((await read('lessons', student)).value[0].notes, 'Урок');
    assert.equal((await save('POST', 'lessons', { date: '2026-02-29' }, student)).status, 400);
    assert.equal((await save('DELETE', `songs/${song.id}`, { expected_updated_at: savedSong.value.updated_at }, student)).status, 409);
    const updatedLesson = await save('PATCH', `lessons/${lesson.id}`, { expected_updated_at: lesson.updated_at, notes: 'Updated by student' }, student);
    assert.equal(updatedLesson.status, 200);
    assert.equal((await save('DELETE', `lessons/${lesson.id}`, { expected_updated_at: lesson.updated_at }, teacher)).status, 409);

    // Verify live backup contents and the session/record state after a restart.
    await backup(store.db, join(directory, 'backup.sqlite'));
    const restored = new DatabaseSync(join(directory, 'backup.sqlite'), { readOnly: true });
    assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(restored.prepare('SELECT COUNT(*) AS total FROM records').get().total, 4);
    restored.close();
    await close();
    store.db.close();
    store = openStore(location);
    await start();
    assert.equal((await read('session', teacher)).value.user.email, teacherEmail);
    assert.equal((await read('lessons', teacher)).value[0].notes, 'Updated by student');

    const deleteKey = randomUUID();
    const lessonPath = `lessons/${lesson.id}`;
    const expected = { expected_updated_at: updatedLesson.value.updated_at };
    assert.equal((await save('DELETE', lessonPath, expected, teacher, deleteKey)).status, 200);
    assert.equal((await save('DELETE', lessonPath, expected, teacher, deleteKey)).status, 200);
    assert.equal((await save('DELETE', `songs/${song.id}`, { expected_updated_at: savedSong.value.updated_at }, student)).status, 200);
    assert.equal((await read('songs', teacher)).value.length, 1);
    assert.equal((await read('lessons', student)).value.length, 1);
    assert.equal((await send('POST', 'logout', undefined, { cookie: teacher })).status, 200);
    assert.equal((await read('lessons', teacher)).status, 401);
    assert.equal((await read('lessons', student)).status, 200);
    console.log('Lespal pilot integration checks passed');
} finally {
    if (app?.listening) await close();
    store.db.close();
    await rm(directory, { recursive: true, force: true });
}

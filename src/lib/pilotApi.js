const uncertainRequests = new Map();

export async function request(path, { method = 'GET', body, key } = {}) {
    try {
        const headers = body === undefined ? {} : { 'Content-Type': 'application/json' };
        if (key) headers['Idempotency-Key'] = key;
        const response = await fetch(`/api/${path}`, {
            method,
            headers,
            body,
            credentials: 'same-origin',
            cache: 'no-store',
            signal: AbortSignal.timeout(12000),
        });
        const data = await response.json();
        if (!response.ok) {
            const error = new Error(data.error || 'Lespal could not complete the request.');
            error.status = response.status;
            throw error;
        }
        return data;
    } catch (error) {
        if (error.status) throw error;
        const message = key
            ? 'Could not confirm this change. Retry with the same values to check whether it was saved.'
            : 'Could not connect to Lespal. Check your connection and try again.';
        throw new Error(message, { cause: error });
    }
}

async function mutate(collection, method, payload, id) {
    const path = id ? `${collection}/${id}` : collection;
    const body = JSON.stringify(payload);
    const fingerprint = JSON.stringify([method, path, body]);
    const key = uncertainRequests.get(fingerprint) ?? crypto.randomUUID();
    uncertainRequests.set(fingerprint, key);
    try {
        const result = await request(path, { method, body, key });
        uncertainRequests.delete(fingerprint);
        return result;
    } catch (error) {
        if (error.status && error.status < 500) uncertainRequests.delete(fingerprint);
        throw error;
    }
}

export const listSongs = () => request('songs');
export const listLessons = () => request('lessons');
export const createSong = song => mutate('songs', 'POST', song);
export const createLesson = lesson => mutate('lessons', 'POST', lesson);
export const updateSong = (id, song) => mutate('songs', 'PATCH', song, id);
export const updateLesson = (id, lesson) => mutate('lessons', 'PATCH', lesson, id);
const deleteSong = (id, expected_updated_at) => mutate('songs', 'DELETE', { expected_updated_at }, id);
export const deleteLesson = (id, expected_updated_at) => mutate('lessons', 'DELETE', { expected_updated_at }, id);

export const features = { deleteSong };

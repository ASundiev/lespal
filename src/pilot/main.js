import { formatLessonDate } from '../lib/dateUtils.js';
import { listLessons, listSongs, request } from '../lib/pilotApi.js';

const signInPage = document.querySelector('#pilot-sign-in');
const form = document.querySelector('#pilot-login');
const signInButton = form.querySelector('button[type="submit"]');
const signInStatus = document.querySelector('#pilot-login-status');
const signInError = document.querySelector('#pilot-login-error');
const preview = document.querySelector('#pilot-lessons');
const previewStatus = document.querySelector('#pilot-lessons-status');
const previewError = document.querySelector('#pilot-lessons-error');
const summary = document.querySelector('#pilot-lesson-summary');
const signOutButton = document.querySelector('#pilot-logout');
const retryButton = document.querySelector('#pilot-retry');
const workspace = document.querySelector('#root');

let session;
let workspaceImport;
let restoreCurrent = true;
let signingIn = false;
let leaving = false;

function showError(element, message) {
    element.textContent = message;
    element.hidden = !message;
}

function textElement(tag, text) {
    const element = document.createElement(tag);
    element.textContent = text;
    return element;
}

function previewLesson(lesson, songs) {
    const date = textElement('time', formatLessonDate(lesson.date));
    date.dateTime = lesson.date;
    const article = document.createElement('article');
    article.append(textElement('h2', 'Latest lesson'), date);
    if (lesson.notes) article.append(textElement('p', lesson.notes));

    const songById = new Map(songs.map(song => [String(song.id), song]));
    const linkedSongs = String(lesson.topics ?? '').split(',').map(id => songById.get(id)).filter(Boolean);
    if (linkedSongs.length) {
        const list = document.createElement('ul');
        list.append(...linkedSongs.map(song => textElement('li', song.artist ? `${song.title} · ${song.artist}` : song.title)));
        article.append(list);
    }
    summary.replaceChildren(article);
}

function renderPreview(current, initialLibrary) {
    let latestLesson;
    let songs = [];
    const isCurrent = () => session === current && !leaving && !preview.hidden;

    initialLibrary.lessons.then(lessons => {
        if (!isCurrent()) return;
        latestLesson = lessons[0];
        if (latestLesson) {
            previewLesson(latestLesson, songs);
            previewStatus.textContent = 'Opening workspace…';
        } else {
            previewStatus.textContent = 'No lessons found. Opening workspace…';
        }
    }).catch(error => {
        if (isCurrent()) showError(previewError, error.message);
    });
    initialLibrary.songs.then(result => {
        songs = result;
        if (isCurrent() && latestLesson) previewLesson(latestLesson, songs);
    }).catch(() => {
        // The workspace presents song errors and its regular retry controls.
    });
}

function loadWorkspace() {
    workspaceImport ??= import('./workspace.jsx');
    return workspaceImport;
}

function clearWorkspace() {
    session?.unmount?.();
    session = undefined;
    workspace.hidden = true;
    preview.hidden = true;
    summary.replaceChildren();
}

async function signOut(current) {
    if (current.signOutRequest) return current.signOutRequest;

    current.signOutRequest = request('logout', { method: 'POST' }).then(() => {
        if (session !== current) return;
        clearWorkspace();
        signInPage.hidden = false;
        form.reset();
        showError(signInError, '');
    }).finally(() => {
        current.signOutRequest = undefined;
    });
    return current.signOutRequest;
}

function showWorkspace(current, workspaceModule) {
    return workspaceModule.then(({ mountWorkspace }) => {
        if (session !== current || leaving) return;
        current.unmount = mountWorkspace(workspace, {
            user: current.user,
            signOut: () => signOut(current),
            initialLibrary: current.initialLibrary,
            onInitialLessonsReady: () => {
                if (session !== current || leaving) return;
                workspace.hidden = false;
                preview.hidden = true;
                summary.replaceChildren();
            },
        });
    }).catch(() => {
        if (session !== current || leaving) return;
        showError(previewError, 'Could not open the full workspace. Try again.');
        retryButton.hidden = false;
    });
}

function openWorkspace(user) {
    if (leaving) return;
    restoreCurrent = false;
    const initialLibrary = { lessons: listLessons(), songs: listSongs() };
    const current = { user, initialLibrary };
    session = current;
    signInPage.hidden = true;
    form.reset();
    preview.hidden = false;
    previewStatus.textContent = 'Loading lessons…';
    showError(previewError, '');
    retryButton.hidden = true;
    renderPreview(current, initialLibrary);
    showWorkspace(current, loadWorkspace());
}

function loadStyle(href) {
    return new Promise((resolve, reject) => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = href;
        link.addEventListener('load', resolve, { once: true });
        link.addEventListener('error', () => {
            link.remove();
            reject(new Error('Workspace stylesheet could not load.'));
        }, { once: true });
        document.head.append(link);
    });
}

async function retryWorkspace() {
    // A failed module can stay cached in WebKit even after a page reload.
    const retryUrl = asset => new URL(asset + '?retry=' + Date.now(), window.location.href).href;
    if (import.meta.env.DEV) return import(/* @vite-ignore */ retryUrl('/src/pilot/workspace.jsx'));

    const response = await fetch(retryUrl('./assets/pilot-workspace-manifest.json'));
    if (!response.ok) throw new Error('Workspace manifest could not load.');
    const manifest = await response.json();
    const entry = manifest['src/pilot/workspace.jsx'];
    const [module] = await Promise.all([
        import(/* @vite-ignore */ retryUrl('./' + entry.file)),
        ...entry.css.map(file => loadStyle(retryUrl('./' + file))),
    ]);
    return module;
}

form.addEventListener('input', () => { restoreCurrent = false; });
form.addEventListener('submit', async event => {
    event.preventDefault();
    if (signingIn || leaving) return;
    restoreCurrent = false;
    signingIn = true;
    showError(signInError, '');
    signInStatus.textContent = 'Signing in…';
    signInButton.textContent = 'Signing in…';
    signInButton.disabled = true;

    const values = new FormData(form);
    const email = String(values.get('email') ?? '').trim();
    const password = String(values.get('password') ?? '');
    const login = request('login', { method: 'POST', body: JSON.stringify({ email, password }) });
    loadWorkspace().catch(() => {
        // A workspace download failure is handled after successful sign-in.
    });
    try {
        const { user } = await login;
        openWorkspace(user);
    } catch (error) {
        if (!leaving) showError(signInError, error.message);
    } finally {
        signingIn = false;
        signInButton.disabled = false;
        signInButton.textContent = 'Sign in';
        signInStatus.textContent = '';
    }
});
signInButton.disabled = false;

signOutButton.addEventListener('click', async () => {
    if (!session) return;
    signOutButton.disabled = true;
    try {
        await signOut(session);
    } catch (error) {
        if (!leaving) showError(previewError, error.message);
    } finally {
        signOutButton.disabled = false;
    }
});
retryButton.addEventListener('click', async () => {
    const current = session;
    if (!current) return;
    retryButton.disabled = true;
    showError(previewError, '');
    // Reuse the recovered import after later sign-outs and sign-ins.
    workspaceImport = retryWorkspace();
    try {
        await showWorkspace(current, workspaceImport);
    } finally {
        retryButton.disabled = false;
    }
});

window.addEventListener('pagehide', event => {
    if (!event.persisted) return;
    leaving = true;
    form.reset();
    // Do not snapshot account-specific content for history restoration.
    clearWorkspace();
});
window.addEventListener('pageshow', event => {
    if (event.persisted) window.location.reload();
});

request('session').then(({ user }) => {
    const values = new FormData(form);
    // Some browsers autofill the form without dispatching an input event.
    if (user && restoreCurrent && !values.get('email') && !values.get('password')) openWorkspace(user);
}).catch(error => {
    if (restoreCurrent && !leaving) showError(signInError, error.message);
});

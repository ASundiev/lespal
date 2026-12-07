import React from 'react';
import { createRoot } from 'react-dom/client';
import { AuthProvider } from '../context/PilotAuthContext.jsx';
import App from '../App.jsx';
import '../index.css';

export function mountWorkspace(element, { user, signOut, initialLibrary, onInitialLessonsReady }) {
    const root = createRoot(element);
    root.render(
        <AuthProvider user={user} signOut={signOut}>
            <App initialLibrary={initialLibrary} onInitialLessonsReady={onInitialLessonsReady} />
        </AuthProvider>,
    );
    return () => root.unmount();
}

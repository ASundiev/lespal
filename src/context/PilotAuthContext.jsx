import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { request } from '@/lib/pilotApi';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter-tight/latin-500.css';
import '@fontsource/inter-tight/latin-600.css';
import '@fontsource/inter-tight/latin-700.css';

const AuthContext = createContext({});
const SESSION_RESTORE_GRACE_MS = 150;

export function AuthProvider({ children }) {
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);
    const [authError, setAuthError] = useState('');
    const restoreGeneration = useRef(0);

    function beginSignIn() {
        // A late session response must not replace an active sign-in form.
        restoreGeneration.current += 1;
    }

    useEffect(() => {
        const generation = restoreGeneration.current;
        let active = true;
        const isCurrent = () => active && generation === restoreGeneration.current;
        const showSignIn = setTimeout(() => setLoading(false), SESSION_RESTORE_GRACE_MS);

        request('session').then(({ user: restoredUser }) => {
            if (isCurrent()) setUser(restoredUser);
        }).catch(error => {
            if (isCurrent()) setAuthError(error.message);
        }).finally(() => {
            clearTimeout(showSignIn);
            if (active) setLoading(false);
        });
        return () => {
            active = false;
            clearTimeout(showSignIn);
        };
    }, []);

    const signIn = async (email, password) => {
        beginSignIn();
        setAuthError('');
        const { user: signedInUser } = await request('login', {
            method: 'POST', body: JSON.stringify({ email, password }),
        });
        setUser(signedInUser);
    };

    const signOut = async () => {
        beginSignIn();
        await request('logout', { method: 'POST' });
        setUser(null);
    };

    return <AuthContext.Provider value={{ user, loading, authError, beginSignIn, signIn, signOut }}>
        {children}
    </AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => useContext(AuthContext);

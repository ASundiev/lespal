import React, { createContext, useContext, useEffect, useState } from 'react';
import { request } from '@/lib/pilotApi';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter-tight/latin-500.css';
import '@fontsource/inter-tight/latin-600.css';
import '@fontsource/inter-tight/latin-700.css';

const AuthContext = createContext({});

export function AuthProvider({ children }) {
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);
    const [authError, setAuthError] = useState('');

    useEffect(() => {
        let active = true;
        request('session').then(({ user: restoredUser }) => {
            if (active) setUser(restoredUser);
        }).catch(error => {
            if (active) setAuthError(error.message);
        }).finally(() => {
            if (active) setLoading(false);
        });
        return () => { active = false; };
    }, []);

    const signIn = async (email, password) => {
        setAuthError('');
        const { user: signedInUser } = await request('login', {
            method: 'POST', body: JSON.stringify({ email, password }),
        });
        setUser(signedInUser);
    };

    const signOut = async () => {
        await request('logout', { method: 'POST' });
        setUser(null);
    };

    return <AuthContext.Provider value={{ user, loading, authError, signIn, signOut }}>
        {children}
    </AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => useContext(AuthContext);

import React, { createContext, useContext } from 'react';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter-tight/latin-500.css';
import '@fontsource/inter-tight/latin-600.css';
import '@fontsource/inter-tight/latin-700.css';

const AuthContext = createContext({});

export function AuthProvider({ user, signOut, children }) {
    return <AuthContext.Provider value={{ user, loading: false, signOut }}>
        {children}
    </AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => useContext(AuthContext);

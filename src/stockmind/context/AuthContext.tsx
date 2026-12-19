import React, { createContext, useContext, useEffect, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { apiFetch } from '../lib/api';
import type { UserRole } from '../engine/types';

export interface SessionUser {
  id: number;
  email: string;
  fullName: string;
  role: UserRole;
  permissions: string[];
  department?: string;
}

interface AuthContextValue {
  user: SessionUser | null;
  loading: boolean;
  notOnTeam: boolean;
  signedInEmail: string | null;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const SESSION_LOGGED_KEY = 'stockmind_session_logged';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [notOnTeam, setNotOnTeam] = useState(false);
  const [signedInEmail, setSignedInEmail] = useState<string | null>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    const saved = localStorage.getItem('stockmind_theme');
    if (saved === 'dark') setTheme('dark');
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    localStorage.setItem('stockmind_theme', theme);
  }, [theme]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase.auth.getSession();
      const session = data.session;
      if (!cancelled) setSignedInEmail(session?.user.email ?? null);
      try {
        const res = await apiFetch<{ user: SessionUser | null; notOnTeam?: boolean }>('/api/auth/me');
        if (cancelled) return;
        setUser(res.user);
        setNotOnTeam(Boolean(res.notOnTeam));
        // Record one sign-in per browser session in the audit log, as the original login did.
        if (res.user && session && sessionStorage.getItem(SESSION_LOGGED_KEY) !== session.user.id) {
          sessionStorage.setItem(SESSION_LOGGED_KEY, session.user.id);
          apiFetch('/api/auth/session-start', { method: 'POST' }).catch(() => undefined);
        }
      } catch {
        if (!cancelled) setUser(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const logout = async () => {
    await queryClient.cancelQueries();
    queryClient.clear();
    sessionStorage.removeItem(SESSION_LOGGED_KEY);
    await supabase.auth.signOut();
    setUser(null);
    navigate({ to: '/auth', replace: true });
  };

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  };

  return (
    <AuthContext.Provider value={{ user, loading, notOnTeam, signedInEmail, theme, toggleTheme, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

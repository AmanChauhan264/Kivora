'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { adminApi, onAdminSessionExpired, setInMemoryAccessToken } from '@/lib/api';
import type { AuthUser } from '@/lib/types';

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  isAdmin: boolean;
  login: (email: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const queryClient = useQueryClient();

  const clearSession = useCallback(() => {
    setInMemoryAccessToken(null);
    setUser(null);
    queryClient.clear();
  }, [queryClient]);

  useEffect(() => {
    onAdminSessionExpired(() => clearSession());

    let active = true;
    (async () => {
      try {
        const token = await adminApi.refreshAccessToken();
        if (token && active) {
          const meRes = await adminApi.get<{ user: AuthUser } | AuthUser>('/auth/me');
          const me = 'user' in meRes && meRes.user ? meRes.user : (meRes as AuthUser);
          if (active && me.role === 'ADMIN' && me.isActive) {
            setUser(me);
          } else if (active) {
            clearSession();
          }
        }
      } catch {
        if (active) clearSession();
      } finally {
        if (active) setIsLoading(false);
      }
    })();

    return () => {
      active = false;
      onAdminSessionExpired(null);
    };
  }, [clearSession]);

  const login = useCallback(
    async (email: string, password: string): Promise<AuthUser> => {
      const res = await adminApi.post<{ user: AuthUser; tokens: { accessToken: string } }>(
        '/auth/login',
        { email, password },
        { skipAuth: true }
      );
      setInMemoryAccessToken(res.tokens.accessToken);
      if (res.user.role !== 'ADMIN') {
        await adminApi.post('/auth/logout', {}).catch(() => undefined);
        clearSession();
        throw new Error('Administrator privileges are required to access this console.');
      }
      setUser(res.user);
      return res.user;
    },
    [clearSession]
  );

  const logout = useCallback(async () => {
    try {
      await adminApi.post('/auth/logout', {});
    } catch {
      // Clear local session regardless
    } finally {
      clearSession();
    }
  }, [clearSession]);

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        isAdmin: Boolean(user && user.role === 'ADMIN' && user.isActive),
        login,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

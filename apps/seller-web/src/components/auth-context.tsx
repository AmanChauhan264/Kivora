'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { onSellerSessionExpired, sellerApi, setInMemoryAccessToken } from '@/lib/api';
import type { AuthUser } from '@/lib/types';

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isApprovedSeller: boolean;
  login: (email: string, password: string) => Promise<AuthUser>;
  registerSeller: (payload: {
    email: string;
    password: string;
    firstName: string;
    lastName: string;
    storeName: string;
    panNumber: string;
    gstin?: string;
    phone?: string;
  }) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<AuthUser | null>;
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

  const refreshUser = useCallback(async (): Promise<AuthUser | null> => {
    try {
      const meRes = await sellerApi.get<{ user: AuthUser } | AuthUser>('/auth/me');
      const me = 'user' in meRes && meRes.user ? meRes.user : (meRes as AuthUser);
      setUser(me);
      return me;
    } catch {
      clearSession();
      return null;
    }
  }, [clearSession]);

  useEffect(() => {
    onSellerSessionExpired(() => {
      clearSession();
    });

    let active = true;
    (async () => {
      try {
        // Attempt silent restoration via HttpOnly refresh cookie
        const token = await sellerApi.refreshAccessToken();
        if (token && active) {
          const meRes = await sellerApi.get<{ user: AuthUser } | AuthUser>('/auth/me');
          const me = 'user' in meRes && meRes.user ? meRes.user : (meRes as AuthUser);
          if (active) setUser(me);
        }
      } catch {
        if (active) clearSession();
      } finally {
        if (active) setIsLoading(false);
      }
    })();

    return () => {
      active = false;
      onSellerSessionExpired(null);
    };
  }, [clearSession]);

  const login = useCallback(async (email: string, password: string): Promise<AuthUser> => {
    const res = await sellerApi.post<{
      user: AuthUser;
      tokens: { accessToken: string };
    }>('/auth/login', { email, password }, { skipAuth: true });
    setInMemoryAccessToken(res.tokens.accessToken);
    setUser(res.user);
    return res.user;
  }, []);

  const registerSeller = useCallback(
    async (payload: {
      email: string;
      password: string;
      firstName: string;
      lastName: string;
      storeName: string;
      panNumber: string;
      gstin?: string;
      phone?: string;
    }): Promise<AuthUser> => {
      const res = await sellerApi.post<{
        user: AuthUser;
        tokens: { accessToken: string };
      }>('/auth/register/seller', payload, { skipAuth: true });
      setInMemoryAccessToken(res.tokens.accessToken);
      setUser(res.user);
      return res.user;
    },
    []
  );

  const logout = useCallback(async () => {
    try {
      await sellerApi.post('/auth/logout', {});
    } catch {
      // Ignore network errors on logout and clear local session
    } finally {
      clearSession();
    }
  }, [clearSession]);

  const isApprovedSeller = Boolean(
    user &&
    user.role === 'SELLER' &&
    user.isActive &&
    user.sellerProfile?.kycVerified &&
    user.sellerProfile?.store?.status === 'ACTIVE'
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        isAuthenticated: Boolean(user),
        isApprovedSeller,
        login,
        registerSeller,
        logout,
        refreshUser,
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

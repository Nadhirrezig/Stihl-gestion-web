"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, ApiError, setUnauthorizedHandler, tokenStore } from "./api";
import type { CurrentUser, Permission } from "./types";

/**
 * Utilisateur connecté et messages (équivalent de currentUser + notices de l'application Android).
 * Les droits viennent du serveur : l'interface masque ce que le rôle ne permet pas, et le serveur refuse le reste.
 */
type Notice = { id: number; text: string; isError: boolean };

type SessionValue = {
  user: CurrentUser | null;
  loading: boolean;
  can: (p: Permission) => boolean;
  signIn: (token: string, user: CurrentUser) => void;
  signOut: () => void;
  refresh: () => Promise<void>;
  notify: (text: string, isError?: boolean) => void;
  notifyError: (error: unknown) => void;
  notice: Notice | null;
  dismiss: () => void;
};

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice | null>(null);

  const signOut = useCallback(() => {
    tokenStore.clear();
    setUser(null);
  }, []);

  const refresh = useCallback(async () => {
    if (!tokenStore.get()) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      setUser(await api<CurrentUser>("/auth/me"));
    } catch {
      signOut();
    } finally {
      setLoading(false);
    }
  }, [signOut]);

  useEffect(() => {
    setUnauthorizedHandler(signOut);
    void refresh();
  }, [refresh, signOut]);

  // Un compte désactivé ou un rôle modifié par l'administrateur s'applique sans se reconnecter.
  useEffect(() => {
    if (!user) return;
    const timer = setInterval(() => void refresh(), 60_000);
    return () => clearInterval(timer);
  }, [user, refresh]);

  // Le message le plus récent remplace celui affiché (pendant une série de scans, on voit toujours le dernier).
  const notify = useCallback((text: string, isError = false) => setNotice({ id: Date.now(), text, isError }), []);
  const notifyError = useCallback(
    (error: unknown) => notify(error instanceof ApiError ? error.message : "Erreur inattendue.", true),
    [notify],
  );

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.isError ? 8000 : 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const value = useMemo<SessionValue>(
    () => ({
      user,
      loading,
      can: (p) => !!user?.permissions.includes(p),
      signIn: (token, u) => {
        tokenStore.set(token);
        setUser(u);
      },
      signOut,
      refresh,
      notify,
      notifyError,
      notice,
      dismiss: () => setNotice(null),
    }),
    [user, loading, signOut, refresh, notify, notifyError, notice],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("SessionProvider manquant");
  return ctx;
}

/** Chargement d'une ressource de l'API, avec rechargement manuel. */
export function useApi<T>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      setData(await api<T>(path));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, "ERROR", "Erreur inattendue."));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => {
    void load();
  }, [load]);
  return { data, error, loading, reload: load, setData };
}

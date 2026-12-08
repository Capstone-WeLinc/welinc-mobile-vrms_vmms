import NetInfo from '@react-native-community/netinfo';
import * as SecureStore from 'expo-secure-store';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { USER_KEY } from '../services/mobileAuthRefresh';
import { cachedPermissions, refreshPermissions } from './api/endpoints';
import { nextPermissions } from './logic/permissions';
import { refreshClockFromServer } from './sync/clockStore';
import type { VrmsPermissions } from './types';

// VRMS spec 0035 child 0002: what every Repairs screen needs from the app, given once by the
// shell around the navigator (screens in a stack take no props from App.tsx).

export type VrmsSession = {
  userId: string;
  /** Signed-in user's email when known (used to match step ticks for AC-18). */
  userEmail: string | null;
  /** Grows when a VRMS push arrives while the app is open: lists and To check refresh (AC-25). */
  refreshSignal: number;
  /** The phone has no connection (the Offline pill, AC-11; the chief's lock, AC-30). */
  offline: boolean;
  /**
   * AC-4: the caller's VRMS permission keys. Read from vrms_permissions first, then from
   * GET /vrms/permissions/me at sign in, on each return to the foreground and on reconnect;
   * a new object only when `version` changes, so screens re-render only then.
   */
  permissions: VrmsPermissions | null;
};

const Context = createContext<VrmsSession | null>(null);

export function VrmsSessionProvider({ userId, refreshSignal = 0, children }: { userId: string; refreshSignal?: number; children: ReactNode }) {
  const [offline, setOffline] = useState(false);
  const [permissions, setPermissions] = useState<VrmsPermissions | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync(USER_KEY)
      .then((raw) => {
        if (!active || !raw) return;
        const parsed = JSON.parse(raw) as { email?: unknown };
        setUserEmail(typeof parsed.email === 'string' ? parsed.email : null);
      })
      .catch(() => {
        if (active) setUserEmail(null);
      });
    return () => {
      active = false;
    };
  }, [userId]);

  useEffect(() => {
    if (refreshSignal > 0 && userId) void refreshClockFromServer(userId);
  }, [refreshSignal, userId]);

  useEffect(
    () =>
      NetInfo.addEventListener((state) => {
        setOffline(state.isConnected === false || state.isInternetReachable === false);
      }),
    [],
  );

  useEffect(() => {
    let active = true;
    const refresh = () =>
      refreshPermissions()
        .then(({ permissions: fetched }) => active && setPermissions((current) => nextPermissions(current, fetched)))
        .catch(() => undefined);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the cached copy and the server answer arrive later
    setPermissions(null);
    void cachedPermissions()
      .then((cached) => active && cached && setPermissions((current) => current ?? cached))
      .catch(() => undefined)
      .finally(() => void refresh());
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    let wasOffline = false;
    const net = NetInfo.addEventListener((state) => {
      const nowOffline = state.isConnected === false || state.isInternetReachable === false;
      if (wasOffline && !nowOffline) void refresh();
      wasOffline = nowOffline;
    });
    return () => {
      active = false;
      app.remove();
      net();
    };
  }, [userId]);

  const value = useMemo(() => ({ userId, userEmail, refreshSignal, offline, permissions }), [userId, userEmail, refreshSignal, offline, permissions]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useVrmsSession(): VrmsSession {
  const session = useContext(Context);
  if (!session) throw new Error('Repairs screens need VrmsSessionProvider around the navigator.');
  return session;
}

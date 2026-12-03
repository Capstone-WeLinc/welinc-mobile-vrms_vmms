import NetInfo from '@react-native-community/netinfo';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

// VRMS spec 0035 child 0002: what every Repairs screen needs from the app, given once by the
// shell around the navigator (screens in a stack take no props from App.tsx).

export type VrmsSession = {
  userId: string;
  /** Grows when a VRMS push arrives while the app is open: lists and To check refresh (AC-25). */
  refreshSignal: number;
  /** The phone has no connection (the Offline pill, AC-11; the chief's lock, AC-30). */
  offline: boolean;
};

const Context = createContext<VrmsSession | null>(null);

export function VrmsSessionProvider({ userId, refreshSignal = 0, children }: { userId: string; refreshSignal?: number; children: ReactNode }) {
  const [offline, setOffline] = useState(false);
  useEffect(
    () =>
      NetInfo.addEventListener((state) => {
        setOffline(state.isConnected === false || state.isInternetReachable === false);
      }),
    [],
  );
  const value = useMemo(() => ({ userId, refreshSignal, offline }), [userId, refreshSignal, offline]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useVrmsSession(): VrmsSession {
  const session = useContext(Context);
  if (!session) throw new Error('Repairs screens need VrmsSessionProvider around the navigator.');
  return session;
}

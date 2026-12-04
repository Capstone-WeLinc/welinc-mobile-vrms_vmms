import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import type { PreferenceReset, VrmsPreferencesSource } from '../../services/repairNotifications';
import { vrmsApi, vrmsErrorMessage } from '../api/client';
import { applyReset, normalizeChanges, type PreferencesView } from '../logic/preferences';
import type { PushPermission } from '../logic/push';
import { readPushPermission } from '../push/pushDevice';

// VRMS spec 0035 child 0002, AC-33 and AC-34: one shared copy of the Repairs notification
// preferences for the Profile row and the Repair notifications screen. A save shows at once,
// PUTs, and on failure puts the view back and rejects (the screen shows the toast with Retry).

const URL = '/vrms/notifications/preferences';

type State = { view: PreferencesView | null; loading: boolean; error: string | null; pushPermission: PushPermission };

let state: State = { view: null, loading: false, error: null, pushPermission: 'ask' };
const listeners = new Set<() => void>();
let saveSeq = 0;
let loadSeq = 0;

function set(next: Partial<State>) {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function refresh(): Promise<void> {
  const mine = ++loadSeq;
  set({ loading: true });
  try {
    const { data } = await vrmsApi.get<PreferencesView>(URL);
    if (mine === loadSeq) set({ view: data, loading: false, error: null });
  } catch (error) {
    if (mine === loadSeq) set({ loading: false, error: vrmsErrorMessage(error, "Couldn't load your Repairs notifications.") });
  }
}

async function save(changes: PreferenceReset[]): Promise<void> {
  const before = state.view;
  if (!before || changes.length === 0) return;
  const mine = ++saveSeq;
  const sent = normalizeChanges(before, changes);
  set({ view: applyReset(before, sent) });
  try {
    const { data } = await vrmsApi.put<PreferencesView>(URL, sent);
    if (mine === saveSeq) set({ view: data });
  } catch (error) {
    if (mine === saveSeq) set({ view: before });
    throw error;
  }
}

export function useVrmsPreferences(enabled: boolean): VrmsPreferencesSource {
  const snapshot = useSyncExternalStore(subscribe, () => state);
  useEffect(() => {
    if (!enabled) return;
    if (!state.view && !state.loading) void refresh();
    // Back from the phone's settings: show the new push permission.
    const check = () => void readPushPermission().then((pushPermission) => set({ pushPermission })).catch(() => undefined);
    check();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') check();
    });
    return () => sub.remove();
  }, [enabled]);
  const reload = useCallback(() => refresh(), []);
  return { ...snapshot, save, refresh: reload };
}

/** Sign out or another person: forget the last person's copy. */
export function clearVrmsPreferences(): void {
  loadSeq++;
  saveSeq++;
  state = { view: null, loading: false, error: null, pushPermission: state.pushPermission };
  listeners.forEach((listener) => listener());
}

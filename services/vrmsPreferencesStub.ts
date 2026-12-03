import { useCallback, useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { vrmsApi, vrmsErrorMessage } from "../vrms/api/client";
import type { NotificationPreferences, PushPermission } from "../vrms/logic/push";
import { readPushPermission } from "../vrms/push/pushDevice";
import type { PreferenceReset, PreferenceWithExample, VrmsPreferencesSource } from "./repairNotifications";

// STAND-IN until repairs ships useVrmsPreferences (VRMS spec 0035 child 0002, task 9, option A):
// one shared copy of GET /vrms/notifications/preferences for the Profile row and the Repair
// notifications screen, saved with PUT (optimistic, put back on failure). Delete it when
// vrms/screens exports the real hook.

type View = NotificationPreferences & { types: PreferenceWithExample[] };
type State = { view: View | null; loading: boolean; error: string | null; pushPermission: PushPermission };

const URL = "/vrms/notifications/preferences";
let state: State = { view: null, loading: false, error: null, pushPermission: "ask" };
const listeners = new Set<() => void>();
let saveSeq = 0;

function set(next: Partial<State>) {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The view right after a change, before the server answers; `null` shows the default again. */
export function applyReset(view: View, changes: PreferenceReset[]): View {
  const byType = new Map(changes.map((change) => [change.type, change]));
  return {
    ...view,
    types: view.types.map((t) => {
      const change = byType.get(t.type);
      if (!change) return t;
      const cleared = change.bell === null && change.email === null && change.push === null;
      return {
        ...t,
        bell: change.bell === undefined || change.bell === null ? t.bell : change.bell,
        email: change.email === undefined ? t.email : change.email === null ? t.emailDefault : change.email,
        push:
          change.push === undefined ? t.push : { ...t.push, value: change.push === null ? t.push.default : change.push },
        customized: !cleared,
      };
    }),
  };
}

async function refresh() {
  set({ loading: true });
  try {
    const { data } = await vrmsApi.get<View>(URL);
    set({ view: data, loading: false, error: null });
  } catch (error) {
    set({ loading: false, error: vrmsErrorMessage(error, "Couldn't load your Repairs notifications.") });
  }
}

async function save(changes: PreferenceReset[]) {
  const before = state.view;
  if (!before || changes.length === 0) return;
  const mine = ++saveSeq;
  set({ view: applyReset(before, changes) });
  try {
    const { data } = await vrmsApi.put<View>(URL, changes);
    if (mine === saveSeq) set({ view: data });
  } catch (error) {
    if (mine === saveSeq) set({ view: before });
    throw error;
  }
}

export function useVrmsPreferencesStub(enabled: boolean): VrmsPreferencesSource {
  const snapshot = useSyncExternalStore(subscribe, () => state);
  useEffect(() => {
    if (!enabled) return;
    if (!state.view && !state.loading) void refresh();
    const check = () => void readPushPermission().then((pushPermission) => set({ pushPermission })).catch(() => undefined);
    check();
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") check();
    });
    return () => sub.remove();
  }, [enabled]);
  const reload = useCallback(() => refresh(), []);
  return { ...snapshot, save, refresh: reload };
}

/** A real sign out or another person: forget the last person's copy. */
export function clearVrmsPreferencesStub() {
  state = { view: null, loading: false, error: null, pushPermission: state.pushPermission };
  listeners.forEach((listener) => listener());
}

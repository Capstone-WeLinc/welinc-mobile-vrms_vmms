import type { PreferenceReset, PreferenceWithExample } from '../../services/repairNotifications';
import type { NotificationPreferences } from './push';

// VRMS spec 0035 child 0002, AC-33 and AC-34: the Repair notifications view right after a change,
// before the server answers. `null` puts a channel back to its default. "Customized" is by value:
// a type is customized only while a channel differs from its default (the bell's default is on),
// so switching Push on and off again leaves nothing to reset.

export type PreferencesView = NotificationPreferences & { types: PreferenceWithExample[] };

const BELL_DEFAULT = true;

type Pref = PreferencesView['types'][number];

function differs(t: Pick<Pref, 'bell' | 'email' | 'emailDefault' | 'push'>): boolean {
  return t.bell !== BELL_DEFAULT || t.email !== t.emailDefault || t.push.value !== t.push.default;
}

/**
 * What the PUT sends: a channel set to its default goes as `null`, and so does any other channel
 * of that type already at its default, so the server deletes the stored row once nothing differs.
 */
export function normalizeChanges(view: PreferencesView, changes: PreferenceReset[]): PreferenceReset[] {
  const byType = new Map(view.types.map((t) => [t.type, t]));
  return changes.map((change) => {
    const t = byType.get(change.type);
    if (!t) return change;
    const bell = change.bell === undefined ? t.bell : (change.bell ?? BELL_DEFAULT);
    const email = change.email === undefined ? t.email : (change.email ?? t.emailDefault);
    const push = change.push === undefined ? t.push.value : (change.push ?? t.push.default);
    return {
      type: change.type,
      ...(change.bell !== undefined || bell === BELL_DEFAULT ? { bell: bell === BELL_DEFAULT ? null : bell } : {}),
      ...(change.email !== undefined || email === t.emailDefault ? { email: email === t.emailDefault ? null : email } : {}),
      ...(change.push !== undefined || push === t.push.default ? { push: push === t.push.default ? null : push } : {}),
    };
  });
}

export function applyReset(view: PreferencesView, changes: PreferenceReset[]): PreferencesView {
  const byType = new Map(changes.map((change) => [change.type, change]));
  return {
    ...view,
    types: view.types.map((t) => {
      const change = byType.get(t.type);
      if (!change) return t;
      const next = {
        ...t,
        bell: change.bell === undefined ? t.bell : (change.bell ?? BELL_DEFAULT),
        email: change.email === undefined ? t.email : (change.email ?? t.emailDefault),
        push: change.push === undefined ? t.push : { ...t.push, value: change.push ?? t.push.default },
      };
      return { ...next, customized: differs(next) };
    }),
  };
}

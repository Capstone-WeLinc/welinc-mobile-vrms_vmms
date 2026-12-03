import type { PreferenceReset, PreferenceWithExample } from '../../services/repairNotifications';
import type { NotificationPreferences } from './push';

// VRMS spec 0035 child 0002, AC-33 and AC-34: the Repair notifications view right after a change,
// before the server answers. `null` puts a channel back to its default (the server keeps no bell
// default on the phone, so a bell reset waits for the answer); a type with every channel reset
// is no longer customized.

export type PreferencesView = NotificationPreferences & { types: PreferenceWithExample[] };

export function applyReset(view: PreferencesView, changes: PreferenceReset[]): PreferencesView {
  const byType = new Map(changes.map((change) => [change.type, change]));
  return {
    ...view,
    types: view.types.map((t) => {
      const change = byType.get(t.type);
      if (!change) return t;
      const cleared = change.bell === null && change.email === null && change.push === null;
      return {
        ...t,
        bell: change.bell == null ? t.bell : change.bell,
        email: change.email === undefined ? t.email : change.email === null ? t.emailDefault : change.email,
        push: change.push === undefined ? t.push : { ...t.push, value: change.push === null ? t.push.default : change.push },
        customized: !cleared,
      };
    }),
  };
}

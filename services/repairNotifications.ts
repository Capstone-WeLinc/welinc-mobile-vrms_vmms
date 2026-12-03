import {
  groupPreferences,
  type NotificationPreference,
  type NotificationPreferences,
  type PushPermission,
} from "../vrms/logic/push";

// VRMS spec 0035 child 0002, AC-33 and AC-34 (N2b): the Profile's Repairs row and the Repair
// notifications screen, as pure rules over `GET /vrms/notifications/preferences`. The calls
// themselves go through vrms/** (VrmsPreferencesSource).

/** A preference type with the server's push preview (AC-37). */
export type PreferenceWithExample = NotificationPreference & { example?: { title: string; message: string } };

/** One type's change for `PUT /vrms/notifications/preferences`: `null` clears back to the default. */
export type PreferenceReset = { type: string; bell?: boolean | null; email?: boolean | null; push?: boolean | null };

/** What the Profile needs from vrms/**: `useVrmsPreferences(enabled)`. */
export type VrmsPreferencesSource = {
  view: (NotificationPreferences & { types: PreferenceWithExample[] }) | null;
  loading: boolean;
  error: string | null;
  pushPermission: PushPermission;
  /** Saves at once; resolves on success, rejects after putting the view back (AC-34). */
  save: (changes: PreferenceReset[]) => Promise<void>;
  refresh: () => Promise<void>;
};

/** "Push on for 10 of 12 · Email for 2", leaving out what the server can't send. */
export function repairsSummary(view: NotificationPreferences): string {
  const total = view.types.length;
  if (total === 0) return "Nothing in Repairs notifies you";
  const parts: string[] = [];
  if (view.pushAvailable) parts.push(`Push on for ${view.types.filter((t) => t.push.value).length} of ${total}`);
  if (view.emailAvailable) parts.push(`Email for ${view.types.filter((t) => t.email).length}`);
  if (parts.length === 0) parts.push(`Inbox for ${view.types.filter((t) => t.bell).length} of ${total}`);
  return parts.join(" · ");
}

export type Mark = "on" | "off" | "blocked" | "hidden";

/** The three marks at a row's right: push turns amber ("blocked") when the phone blocks it. */
export function preferenceMarks(
  pref: NotificationPreference,
  view: Pick<NotificationPreferences, "pushAvailable" | "emailAvailable">,
  permission: PushPermission,
): { push: Mark; inbox: Mark; email: Mark } {
  const push: Mark = !view.pushAvailable ? "hidden" : !pref.push.value ? "off" : permission === "blocked" ? "blocked" : "on";
  return { push, inbox: pref.bell ? "on" : "off", email: !view.emailAvailable ? "hidden" : pref.email ? "on" : "off" };
}

/** The banners and hidden columns (AC-34). */
export function preferenceBanners(view: Pick<NotificationPreferences, "pushAvailable" | "emailAvailable">, permission: PushPermission) {
  return {
    pushBlocked: view.pushAvailable && permission === "blocked",
    showPush: view.pushAvailable,
    showEmail: view.emailAvailable,
  };
}

/** Every type in the screen's order (the server's groups), for previous and next in the sheet. */
export function orderedTypes<T extends NotificationPreference>(types: T[]): T[] {
  return groupPreferences(types).flatMap((group) => group.types) as T[];
}

/** "3 of 12 · Your work", with the neighbours the sheet's previous and next open. */
export function sheetPosition<T extends NotificationPreference>(types: T[], type: string) {
  const ordered = orderedTypes(types);
  const index = ordered.findIndex((t) => t.type === type);
  if (index < 0) return null;
  return {
    label: `${index + 1} of ${ordered.length} · ${ordered[index].group}`,
    previous: index > 0 ? ordered[index - 1].type : null,
    next: index < ordered.length - 1 ? ordered[index + 1].type : null,
  };
}

/** Back to default shows when the person set this type themselves. */
export function canGoBackToDefault(pref: NotificationPreference): boolean {
  return pref.customized;
}

/** Back to default, and its Undo (the choices as they were, stored again). */
export function backToDefault(pref: NotificationPreference): { change: PreferenceReset; undo: PreferenceReset } {
  return {
    change: { type: pref.type, bell: null, email: null, push: null },
    undo: { type: pref.type, bell: pref.bell, email: pref.email, push: pref.push.value },
  };
}

/** Reset to defaults for every type set by hand, and its Undo; empty when nothing was set. */
export function resetAll(types: NotificationPreference[]): { changes: PreferenceReset[]; undo: PreferenceReset[] } {
  const set = types.filter((t) => t.customized);
  return { changes: set.map((t) => backToDefault(t).change), undo: set.map((t) => backToDefault(t).undo) };
}

// VRMS spec 0035, AC-17, AC-18 and AC-21: the phone push rules as pure functions, so Jest can run
// them without a phone.

/** What a VRMS push carries (AC-19): ids only. */
export type VrmsPushData = { notificationId: string; ticketId: string | null };

/** A push tapped before anyone was signed in: the ticket and whose phone session it came to. */
export type PendingTap = { ticketId: string; ownerId: string | null };

/**
 * AC-21 and build 5 B3: a tap kept while signed out opens only for the person it was sent to (the
 * last one signed in to Repairs on this phone). Anyone else signing in, or an unknown owner, drops it.
 */
export function pendingTicketFor(pending: PendingTap | null, signedInUserId: string | null): string | null {
  if (!pending || !pending.ownerId || !signedInUserId) return null;
  return pending.ownerId === signedInUserId ? pending.ticketId : null;
}

/** The text Profile shows when the phone blocks this app's notifications (AC-18). */
export const PUSH_BLOCKED_TEXT = "Push is off for this app in your phone's settings";

/** The web's text when the server sends no email (spec 0031, AC-26). */
export const EMAIL_UNAVAILABLE_TEXT = "Email isn't set up on this server, so notifications reach your bell only.";

/** A push's data when it is a VRMS push, else null (VMMS and others pass through untouched). */
export function vrmsPushData(data: unknown): VrmsPushData | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.system !== 'vrms' || typeof d.notificationId !== 'string') return null;
  const ticketId =
    typeof d.ticketId === 'string'
      ? d.ticketId
      : typeof d.repairTicketId === 'string'
        ? d.repairTicketId
        : null;
  return { notificationId: d.notificationId, ticketId };
}

/**
 * AC-21: the delivered VRMS pushes for the same ticket other than the newest, to clear from the
 * shade when a new one arrives while the app is open.
 */
export function olderPushesForTicket(
  presented: { id: string; data: unknown }[],
  ticketId: string | null,
  newestId: string,
): string[] {
  if (!ticketId) return [];
  return presented
    .filter((p) => p.id !== newestId && vrmsPushData(p.data)?.ticketId === ticketId)
    .map((p) => p.id);
}

export type PushPermission = 'granted' | 'ask' | 'blocked';

/**
 * AC-18: ask whenever the phone still lets the app ask. Android 13 and later report a permission
 * the app never asked for as `denied` with `canAskAgain`, so `denied` alone never means blocked.
 */
export function pushPermissionOf(status: string, canAskAgain: boolean): PushPermission {
  if (status === 'granted') return 'granted';
  return canAskAgain ? 'ask' : 'blocked';
}

/** An Expo push token as the backend accepts it (`ExponentPushToken[…]` or `ExpoPushToken[…]`). */
export function isExpoPushToken(token: string): boolean {
  return /^Expo(nent)?PushToken\[.+\]$/.test(token) && token.length <= 255;
}

// ---- Profile, Notifications (AC-17): the web's preference rules, as the server answers them

export type PreferenceGroup = 'Your work' | 'Requests' | 'Verification' | 'Deadlines' | 'Other systems';

export interface NotificationPreference {
  type: string;
  label: string;
  group: PreferenceGroup;
  bell: boolean;
  bellLocked: 'all' | 'assigned' | 'none';
  email: boolean;
  emailDefault: boolean;
  push: { value: boolean; default: boolean };
  customized: boolean;
}

export interface NotificationPreferences {
  emailAvailable: boolean;
  pushAvailable: boolean;
  hasPushDevice: boolean;
  types: NotificationPreference[];
}

export type PreferenceChange = { type: string; bell?: boolean; email?: boolean; push?: boolean };

const GROUPS: PreferenceGroup[] = ['Your work', 'Requests', 'Verification', 'Deadlines', 'Other systems'];

export function groupPreferences(types: NotificationPreference[]) {
  return GROUPS.map((group) => ({ group, types: types.filter((t) => t.group === group) })).filter(
    (g) => g.types.length > 0,
  );
}

/** The line under a Bell switch that can't (fully) be turned off, worded like the web. */
export function bellNote(pref: Pick<NotificationPreference, 'bellLocked'>): string | null {
  if (pref.bellLocked === 'all') return 'Always on for your own work';
  if (pref.bellLocked === 'assigned') return 'Your own tickets always reach the bell';
  return null;
}

export function bellDisabled(pref: Pick<NotificationPreference, 'bellLocked'>): boolean {
  return pref.bellLocked === 'all';
}

/** What the list shows right after a switch moves, before the server answers. */
export function applyChange(view: NotificationPreferences, change: PreferenceChange): NotificationPreferences {
  return {
    ...view,
    types: view.types.map((t) =>
      t.type !== change.type
        ? t
        : {
            ...t,
            bell: change.bell ?? t.bell,
            email: change.email ?? t.email,
            push: change.push === undefined ? t.push : { ...t.push, value: change.push },
            customized: true,
          },
    ),
  };
}

import type { VrmsPermissions } from '../types';

// VRMS spec 0035 child 0002: what the Repairs tab shows is decided from the permission keys
// (`GET /vrms/permissions/me`), never from a role code. The server still refuses what the keys
// don't allow.

export type TabKey = 'toCheck' | 'toDo' | 'waiting' | 'done';

export function hasKey(permissions: VrmsPermissions | null, key: string): boolean {
  return Boolean(permissions?.keys.includes(key));
}

/** AC-25: To check needs both `ticket.verify` and `ticket.view_all`. */
export function showsToCheck(permissions: VrmsPermissions | null): boolean {
  return hasKey(permissions, 'ticket.verify') && hasKey(permissions, 'ticket.view_all');
}

/** AC-25: the transfer cards in To check need `ticket.assign` on top. */
export function showsTransferQueue(permissions: VrmsPermissions | null): boolean {
  return showsToCheck(permissions) && hasKey(permissions, 'ticket.assign');
}

/**
 * AC-7 and AC-25: the tab strip. A chief adds To check first; someone outside the roster sees
 * only To check. Before the keys are known, the mechanic's three tabs show.
 */
export function repairTabs(permissions: VrmsPermissions | null): TabKey[] {
  const toCheck = showsToCheck(permissions);
  if (permissions && !permissions.inRoster) return toCheck ? ['toCheck'] : [];
  return toCheck ? ['toCheck', 'toDo', 'waiting', 'done'] : ['toDo', 'waiting', 'done'];
}

/** AC-25: the strip opens on To check only when something waits there. */
export function firstTab(tabs: TabKey[], toCheckCount: number): TabKey | null {
  if (tabs[0] === 'toCheck' && (toCheckCount > 0 || tabs.length === 1)) return 'toCheck';
  return tabs.find((tab) => tab !== 'toCheck') ?? tabs[0] ?? null;
}

/** AC-4: a changed `version` refreshes the tab, its To check gate and the "…" menu. */
/** AC-4: keep the current object while `version` is the same, so nothing re-renders. */
export function nextPermissions(current: VrmsPermissions | null, fetched: VrmsPermissions): VrmsPermissions {
  return current && !permissionsChanged(current, fetched) ? current : fetched;
}

export function permissionsChanged(before: VrmsPermissions | null, after: VrmsPermissions): boolean {
  return before === null || String(before.version) !== String(after.version);
}

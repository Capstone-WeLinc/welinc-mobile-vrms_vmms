import type { VrmsPermissions } from '../types';

// VRMS spec 0035 child 0002: what the Repairs tab shows is decided from the permission keys
// (`GET /vrms/permissions/me`), never from a role code. The server still refuses what the keys
// don't allow.

export type TabKey = 'toCheck' | 'myWork' | 'team' | 'toDo' | 'waiting' | 'done';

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

/** The garage's people and their jobs: the roster read's own keys. */
export function showsTeam(permissions: VrmsPermissions | null): boolean {
  return showsToCheck(permissions) && (hasKey(permissions, 'mechanics.view') || hasKey(permissions, 'team.manage'));
}

/**
 * AC-7, AC-25 and D4b M1: a chief gets To check, My work (only in the roster: nobody else can hold
 * jobs) and Team; a mechanic To do, Waiting and Done. Before the keys are known, the mechanic's show.
 */
export function repairTabs(permissions: VrmsPermissions | null): TabKey[] {
  const toCheck = showsToCheck(permissions);
  const inRoster = permissions?.inRoster !== false;
  if (toCheck) return ['toCheck', ...(inRoster ? (['myWork'] as const) : []), ...(showsTeam(permissions) ? (['team'] as const) : [])];
  return inRoster ? ['toDo', 'waiting', 'done'] : [];
}

/** The strip opens on its first tab: To check for a chief (it always has something to show), To do for a mechanic. */
export function firstTab(tabs: TabKey[]): TabKey | null {
  return tabs[0] ?? null;
}

/** AC-4: a changed `version` refreshes the tab, its To check gate and the "…" menu. */
/** AC-4: keep the current object while `version` is the same, so nothing re-renders. */
export function nextPermissions(current: VrmsPermissions | null, fetched: VrmsPermissions): VrmsPermissions {
  return current && !permissionsChanged(current, fetched) ? current : fetched;
}

export function permissionsChanged(before: VrmsPermissions | null, after: VrmsPermissions): boolean {
  return before === null || String(before.version) !== String(after.version);
}

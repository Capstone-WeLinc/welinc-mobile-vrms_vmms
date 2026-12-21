import type { VrmsPermissions } from '../types';

// VRMS spec 0035 child 0002: what the Repairs tab shows is decided from the permission keys
// (`GET /vrms/permissions/me`), never from a role code. The server still refuses what the keys
// don't allow.

export type TabKey = 'toCheck' | 'myWork' | 'team' | 'toDo' | 'waiting' | 'done';

export function hasKey(permissions: VrmsPermissions | null, key: string): boolean {
  return Boolean(permissions?.keys.includes(key));
}

/**
 * VRMS spec 0004, AC-31 (owner, 2026-12-12): an unlocked ticket matters only to people who can still
 * change a finished ticket (Admin and Chief by default), never to a plain mechanic.
 */
export const LOCK_STATE_KEYS = ['ticket.unlock', 'ticket.edit', 'ticket.assign', 'ticket.costs.edit', 'ticket.time.manage'];

export function seesLockState(permissions: VrmsPermissions | null): boolean {
  return LOCK_STATE_KEYS.some((key) => hasKey(permissions, key));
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

/** AC-4: keep the current object while nothing the screens read has changed, so nothing re-renders. */
export function nextPermissions(current: VrmsPermissions | null, fetched: VrmsPermissions): VrmsPermissions {
  return current && !permissionsChanged(current, fetched) ? current : fetched;
}

/**
 * AC-4: a changed answer refreshes the tab, its To check gate and the "…" menu. `version` only counts
 * edits to the role matrix, so a new role, garage or roster place is read from the answer itself.
 */
export function permissionsChanged(before: VrmsPermissions | null, after: VrmsPermissions): boolean {
  return before === null || fingerprint(before) !== fingerprint(after);
}

function fingerprint({ version, keys, modules, inRoster, garages }: VrmsPermissions): string {
  return JSON.stringify([
    String(version),
    [...(keys ?? [])].sort(),
    Object.entries(modules ?? {}).sort(([a], [b]) => a.localeCompare(b)),
    inRoster,
    garages ? [garages.all, garages.items.map((garage) => `${garage.id} ${garage.name}`).sort()] : null,
  ]);
}

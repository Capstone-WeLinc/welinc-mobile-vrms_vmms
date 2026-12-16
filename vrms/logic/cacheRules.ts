import type { TicketDetail, TicketView } from '../types';

// VRMS spec 0035, AC-6 and the data model: pure rules for the `vrms_tickets` cache, kept apart
// from SQLite so they can be unit tested.

/**
 * 2: `sync_outbox` and `vrms_tickets.pending_count` (child 0001).
 * 3: `in_signoff`, `in_done`, `vrms_transfer_requests`, `vrms_knowledge_entries` (child 0002, AC-39).
 * 4: the knowledge copies hold spec 0044's fix (version, headline, Unsafe, parts, Applies to), AC-47.
 * 5: the headline holds uses and last used, not a percent (spec 0051 AC-7), so guide copies refetch.
 */
export const VRMS_SCHEMA_VERSION = 5;

/** The cached lists; each has its own flag on `vrms_tickets`, independent of the others. */
export type TicketList = 'mine' | 'history' | 'signoff' | 'done';
export type ListFlag = 'in_mine' | 'in_history' | 'in_signoff' | 'in_done';
export const LIST_FLAG: Record<TicketList, ListFlag> = {
  mine: 'in_mine',
  history: 'in_history',
  signoff: 'in_signoff',
  done: 'in_done',
};
const FLAGS: ListFlag[] = ['in_mine', 'in_history', 'in_signoff', 'in_done'];
export const PAGE_SIZE = 20;

export type CachedTicketRow = {
  id: string;
  owner_user_id: string;
  json: string;
  has_detail: number;
  in_mine: number;
  in_history: number;
  /** Version 3 (child 0002): absent on rows read before the upgrade ran. */
  in_signoff?: number;
  in_done?: number;
  sort_key: number;
  updated_at: string;
  fetched_at: string;
  /** Child 0001, AC-3: this ticket's waiting changes; absent on rows written before version 2. */
  pending_count?: number;
};

/** The list's position for item `index` of page `page` (1 based), so pages keep the server's order. */
export function sortKeyFor(page: number, index: number, pageSize: number = PAGE_SIZE): number {
  return (page - 1) * pageSize + index;
}

/**
 * The row a list item writes. A cached detail survives when the server's `updatedAt` is the
 * same (the list carries no `moves`); a newer list copy replaces it and marks the detail stale.
 */
export function mergeListItem(
  existing: CachedTicketRow | null,
  item: TicketView,
  input: { ownerUserId: string; list: TicketList; sortKey: number; fetchedAt: string },
): CachedTicketRow {
  const keepDetail = Boolean(existing?.has_detail) && existing?.updated_at === item.updatedAt;
  return {
    id: item.id,
    owner_user_id: input.ownerUserId,
    json: keepDetail && existing ? existing.json : JSON.stringify(item),
    has_detail: keepDetail ? 1 : 0,
    ...flagsOf(existing),
    [LIST_FLAG[input.list]]: 1,
    sort_key: input.sortKey,
    updated_at: item.updatedAt,
    fetched_at: input.fetchedAt,
  };
}

/** The row a detail answer writes; the list flags and position stay as they were. */
export function mergeDetail(
  existing: CachedTicketRow | null,
  detail: TicketDetail,
  input: { ownerUserId: string; fetchedAt: string },
): CachedTicketRow {
  return {
    id: detail.id,
    owner_user_id: input.ownerUserId,
    json: JSON.stringify(detail),
    has_detail: 1,
    ...flagsOf(existing),
    sort_key: existing?.sort_key ?? Number.MAX_SAFE_INTEGER,
    updated_at: detail.updatedAt,
    fetched_at: input.fetchedAt,
  };
}

function flagsOf(existing: CachedTicketRow | null): Record<ListFlag, number> {
  return {
    in_mine: existing?.in_mine ?? 0,
    in_history: existing?.in_history ?? 0,
    in_signoff: existing?.in_signoff ?? 0,
    in_done: existing?.in_done ?? 0,
  };
}

/**
 * Child 0002, AC-39: a cached ticket goes only when no list holds it and no queued change
 * targets it (the outbox draws on top of the cached copy until it sends).
 */
export function canDropTicket(row: Partial<Record<ListFlag, number>>, queuedChanges: number): boolean {
  return queuedChanges === 0 && FLAGS.every((flag) => !row[flag]);
}

/** The known fixes a cached ticket links (from its issues). */
export function linkedEntryIds(tickets: Pick<TicketView, 'issues'>[]): Set<string> {
  const ids = new Set<string>();
  for (const ticket of tickets) {
    for (const issue of ticket.issues ?? []) {
      if (issue.knowledgeEntry?.id) ids.add(issue.knowledgeEntry.id);
    }
  }
  return ids;
}

/** "Updated just now", "Updated 5 min ago", "Updated 2 h ago", "Updated 3 d ago". */
export function updatedLabel(fetchedAt: string | null, now: Date = new Date()): string | null {
  if (!fetchedAt) return null;
  const seconds = Math.max(0, Math.round((now.getTime() - new Date(fetchedAt).getTime()) / 1000));
  if (seconds < 60) return 'Updated just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `Updated ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Updated ${hours} h ago`;
  return `Updated ${Math.floor(hours / 24)} d ago`;
}

/** A copy younger than this needs no age line. */
const FRESH_MS = 2 * 60_000;

/**
 * AC-6 (build 5, U-2): the line under a Repairs list saying how old its copy is. Nothing while the
 * copy is fresh and the last refresh worked; the age once it is older than 2 min (offline too,
 * where the Offline pill already says why); "Couldn't refresh" after a failed refresh online.
 */
export function freshnessLine(
  state: { fetchedAt: string | null; failed: boolean; offline: boolean },
  now: Date = new Date(),
): string | null {
  const age = updatedLabel(state.fetchedAt, now);
  if (state.failed && !state.offline) return age ? `${age} · Couldn't refresh` : "Couldn't refresh";
  if (!state.fetchedAt) return null;
  return now.getTime() - new Date(state.fetchedAt).getTime() > FRESH_MS ? age : null;
}

/** AC-14, offline: History's search on the cached copy, by plate or repair number. */
export function matchesSearch(ticket: Pick<TicketView, 'vehiclePlate' | 'repairNumber'>, term: string): boolean {
  const needle = term.trim().toLowerCase().replace(/\s+/g, '');
  if (!needle) return true;
  const squash = (text: string) => text.toLowerCase().replace(/\s+/g, '');
  return squash(ticket.vehiclePlate).includes(needle) || squash(ticket.repairNumber).includes(needle);
}

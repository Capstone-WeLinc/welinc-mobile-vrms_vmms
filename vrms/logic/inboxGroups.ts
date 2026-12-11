import type { VrmsGroupItem, VrmsInboxGroup } from '../../services/inboxRows';
import { statusLabel } from './moves';

// VRMS spec 0035 child 0002, task 8 (AC-31, AC-32): the VRMS side of the grouped Inbox. Short
// event names for the rows, the "what is true now" tag from the ticket cache, and the local read
// changes the hook makes before the server answers.

/** Short names of the server's notification types (welinc-backend-vrms notification-catalog.ts). */
const EVENT_NAMES: Record<string, string> = {
  'ticket.assigned': 'Assigned to you',
  'ticket.unassigned': 'Taken off you',
  'transfer.requested': 'Transfer asked',
  'transfer.approved': 'Transfer approved',
  'transfer.rejected': 'Transfer turned down',
  'outsource.approval_needed': 'Shop cost to approve',
  'outsource.approved': 'Shop cost approved',
  'outsource.returned': 'Shop job back',
  'ticket.sent_back': 'Sent back',
  'ticket.verify_requested': 'To check',
  'ticket.verified': 'Verified and closed',
  'ticket.cancelled': 'Cancelled',
  'ticket.status_overridden': 'Status changed',
  'ticket.override_verification': 'Change to check',
  'ticket.priority_changed': 'Priority changed',
  'ticket.due_changed': 'Due date changed',
  'ticket.due_soon': 'Due soon',
  'ticket.overdue': 'Overdue',
  'referral.received': 'New referral',
  'expedite.received': 'Rush request',
  'retirement.requested': 'Retirement asked',
  'retirement.decided': 'Retirement answered',
  'timelog.auto_stopped': 'Clock stopped',
  // Spec 0049, AC-19
  'hold.requested': 'Hold to confirm',
  'hold.confirmed': 'Hold confirmed',
  'hold.rejected': 'Hold rejected',
  'hold.late': 'Parts late',
};

/** "ticket.sent_back" → "Sent back"; an unknown type shows the item's title. */
export function vrmsEventName(type: string, title?: string): string {
  return EVENT_NAMES[type] ?? title ?? type;
}

/** The status an event leaves the ticket in, when it sets one. */
const EVENT_STATUS: Record<string, string> = {
  'ticket.assigned': 'ASSIGNED',
  'ticket.sent_back': 'IN_PROGRESS',
  'ticket.verify_requested': 'FOR_VERIFICATION',
  'ticket.verified': 'CLOSED',
  'ticket.cancelled': 'CANCELLED',
  'outsource.approval_needed': 'PENDING_APPROVAL',
  'outsource.approved': 'OUTSOURCED',
  // Spec 0049: a request leaves it On hold; a rejection of an open hold puts it back In progress
  'hold.requested': 'ON_HOLD',
  'hold.rejected': 'IN_PROGRESS',
};

type CachedStatus = { status: string; statusChangedAt?: string | null };

/**
 * "Now in progress", "Closed" and so on when the cached ticket's status changed after the newest
 * item and isn't the status that item left; null otherwise (and when the cache has no date).
 */
export function nowTagFor(ticket: CachedStatus | undefined, latest: Pick<VrmsGroupItem, 'type' | 'createdAt'>): string | null {
  if (!ticket?.statusChangedAt) return null;
  const changed = Date.parse(ticket.statusChangedAt);
  const at = Date.parse(latest.createdAt);
  if (Number.isNaN(changed) || Number.isNaN(at) || changed <= at) return null;
  if (EVENT_STATUS[latest.type] === ticket.status) return null;
  if (ticket.status === 'CLOSED' || ticket.status === 'CANCELLED') return statusLabel(ticket.status);
  return `Now ${statusLabel(ticket.status).toLowerCase()}`;
}

/** A ticket's group read on the phone before the server answers. */
export function readTicketLocally(groups: VrmsInboxGroup[], ticketId: string, at: string): VrmsInboxGroup[] {
  const read = (item: VrmsGroupItem): VrmsGroupItem => (item.isRead ? item : { ...item, isRead: true, readAt: at });
  return groups.map((group) => (group.ticket?.id === ticketId ? { ...group, unreadCount: 0, latest: read(group.latest), items: group.items.map(read) } : group));
}

/**
 * AC-32: tickets read on this phone stay read when an answer that left the server before the read
 * comes back (the Inbox tab's refresh was still loading when the row was tapped). A group whose
 * newest item is no newer than the read is shown read; a newer item shows unread as it should.
 * `stillAhead` names the tickets the server hasn't caught up with yet, to keep remembering.
 */
export function keepLocalReads(
  groups: VrmsInboxGroup[],
  reads: ReadonlyMap<string, string>,
): { groups: VrmsInboxGroup[]; forcedRead: number; stillAhead: string[] } {
  let forcedRead = 0;
  const stillAhead: string[] = [];
  const shown = groups.map((group) => {
    const id = group.ticket?.id;
    const readAt = id ? reads.get(id) : undefined;
    if (!id || !readAt || group.unreadCount === 0) return group;
    if (Date.parse(group.latest.createdAt) > Date.parse(readAt)) return group;
    forcedRead += 1;
    stillAhead.push(id);
    return readTicketLocally([group], id, readAt)[0];
  });
  return { groups: shown, forcedRead, stillAhead };
}

/** Appends an older page; a group already loaded keeps its place. */
export function appendGroups(loaded: VrmsInboxGroup[], page: VrmsInboxGroup[]): VrmsInboxGroup[] {
  const seen = new Set(loaded.map((group) => group.key));
  return [...loaded, ...page.filter((group) => !seen.has(group.key))];
}

/**
 * A refresh of the first page while older pages are loaded: the new first page, then the loaded
 * groups it doesn't hold that are older than its oldest, so "Load older" keeps its place.
 */
export function refreshFirstPage(loaded: VrmsInboxGroup[], page: VrmsInboxGroup[], olderLoaded: boolean): VrmsInboxGroup[] {
  if (!olderLoaded || page.length === 0) return page;
  const keys = new Set(page.map((group) => group.key));
  const oldest = Math.min(...page.map((group) => Date.parse(group.latest.createdAt)));
  return [...page, ...loaded.filter((group) => !keys.has(group.key) && Date.parse(group.latest.createdAt) <= oldest)];
}

/** Every group read on the phone (Mark all as read) before the server answers. */
export function readAllLocally(groups: VrmsInboxGroup[], at: string): VrmsInboxGroup[] {
  const read = (item: VrmsGroupItem): VrmsGroupItem => (item.isRead ? item : { ...item, isRead: true, readAt: at });
  return groups.map((group) => (group.unreadCount === 0 && group.latest.isRead ? group : { ...group, unreadCount: 0, latest: read(group.latest), items: group.items.map(read) }));
}

/** The offline copy of the first page, kept per person. */
export type CachedInboxPage = { userId: string; groups: VrmsInboxGroup[]; nextCursor: string | null; unreadGroups: number; savedAt: string };

export function cachedPageFor(cached: CachedInboxPage | null, userId: string): CachedInboxPage | null {
  return cached && cached.userId === userId && Array.isArray(cached.groups) ? cached : null;
}

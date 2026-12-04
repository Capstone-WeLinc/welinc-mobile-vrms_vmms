import type { MaintenanceNotification } from "./NotificationService";
import { mergeInbox, type InboxSource, type InboxSystem, type VrmsInboxItem } from "../vrms/logic/inboxMerge";

// VRMS spec 0035 child 0002, AC-31 and AC-32: the Inbox tab's rows. VRMS answers one group per
// ticket (`view=grouped`), VMMS single items; both merge newest first by each row's newest
// `createdAt`, with umbrella AC-15's paging rule. Unread rows sit in New, read rows by day.

/** An item inside a VRMS group: the flat item plus the snapshot it was written from. */
export type VrmsGroupItem = VrmsInboxItem & { data?: Record<string, unknown> };

/** One group of `GET /vrms/notifications/inbox?view=grouped`. */
export type VrmsInboxGroup = {
  /** The ticket id, or the item id for an item with no ticket. */
  key: string;
  ticket: { id: string; repairNumber: string; plate: string } | null;
  latest: VrmsGroupItem;
  /** The newest 5. */
  items: VrmsGroupItem[];
  itemCount: number;
  unreadCount: number;
};

export type InboxRow =
  | { system: "VRMS"; key: string; createdAt: string; unread: boolean; group: VrmsInboxGroup }
  | { system: "VMMS"; key: string; createdAt: string; unread: boolean; item: MaintenanceNotification };

export type InboxSection =
  | { kind: "new"; title: "New"; rows: InboxRow[] }
  | { kind: "day"; title: string; rows: InboxRow[] };

type DatedGroup = VrmsInboxGroup & { id: string; createdAt: string };

/** Merges the pages loaded so far into rows, newest first. */
export function buildInboxRows(
  vmms: InboxSource<MaintenanceNotification>,
  vrms: InboxSource<VrmsInboxGroup>,
): { rows: InboxRow[]; hasMore: boolean; loadFrom: InboxSystem[] } {
  const dated: InboxSource<DatedGroup> = {
    ...vrms,
    items: vrms.items.map((group) => ({ ...group, id: group.key, createdAt: group.latest.createdAt })),
  };
  const merged = mergeInbox(vmms, dated);
  const rows = merged.entries.map((entry): InboxRow => {
    if (entry.system === "VRMS") {
      const { id: _id, createdAt: _at, ...group } = entry.item;
      return { system: "VRMS", key: entry.key, createdAt: entry.createdAt, unread: group.unreadCount > 0, group };
    }
    return {
      system: "VMMS",
      key: entry.key,
      createdAt: entry.createdAt,
      unread: entry.item.readAt === null,
      item: entry.item,
    };
  });
  return { rows, hasMore: merged.hasMore, loadFrom: merged.loadFrom };
}

/** The rows that open in New at a refresh; a row read on screen stays there until the next one. */
export function newRowKeys(rows: InboxRow[]): Set<string> {
  return new Set(rows.filter((row) => row.unread).map((row) => row.key));
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function dayStart(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** "Today", "Yesterday", else "2 Dec" (with the year when it isn't this year), phone's time zone. */
export function dayTitle(iso: string, now: Date): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "Earlier";
  const days = Math.round((dayStart(now) - dayStart(at)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  const label = `${at.getDate()} ${MONTHS[at.getMonth()]}`;
  return at.getFullYear() === now.getFullYear() ? label : `${label} ${at.getFullYear()}`;
}

/**
 * New on top (rows unread now, or in `stickyNew` from the last refresh), then the read rows by
 * day. Empty sections are left out; rows keep their newest first order.
 */
export function sectionInbox(rows: InboxRow[], now: Date, stickyNew: ReadonlySet<string> = new Set()): InboxSection[] {
  const fresh = rows.filter((row) => row.unread || stickyNew.has(row.key));
  const sections: InboxSection[] = fresh.length ? [{ kind: "new", title: "New", rows: fresh }] : [];
  for (const row of rows) {
    if (row.unread || stickyNew.has(row.key)) continue;
    const title = dayTitle(row.createdAt, now);
    const last = sections[sections.length - 1];
    if (last?.kind === "day" && last.title === title) last.rows.push(row);
    else sections.push({ kind: "day", title, rows: [row] });
  }
  return sections;
}

/** AC-32's Undo: exactly the VRMS item ids that were unread in the loaded pages. */
export function unreadVrmsItemIds(groups: VrmsInboxGroup[]): string[] {
  const ids = new Set<string>();
  for (const group of groups) {
    for (const item of [group.latest, ...group.items]) if (!item.isRead) ids.add(item.id);
  }
  return [...ids];
}

/** The rows' read state after Mark all as read, before the next refresh (they stay in New). */
export function markAllReadLocally(groups: VrmsInboxGroup[], vmms: MaintenanceNotification[], at: string) {
  const read = (item: VrmsGroupItem): VrmsGroupItem => (item.isRead ? item : { ...item, isRead: true, readAt: at });
  return {
    groups: groups.map((group) => ({ ...group, unreadCount: 0, latest: read(group.latest), items: group.items.map(read) })),
    vmms: vmms.map((item) => (item.readAt ? item : { ...item, readAt: at })),
  };
}

/** Undo puts back exactly the ids Mark all read took (VMMS stays read: it has no unread route). */
export function undoMarkAllLocally(groups: VrmsInboxGroup[], ids: readonly string[]): VrmsInboxGroup[] {
  const wanted = new Set(ids);
  const unread = (item: VrmsGroupItem): VrmsGroupItem => (wanted.has(item.id) ? { ...item, isRead: false, readAt: null } : item);
  return groups.map((group) => {
    const items = group.items.map(unread);
    const latest = unread(group.latest);
    const back = new Set([latest, ...items].filter((item) => wanted.has(item.id)).map((item) => item.id)).size;
    return back ? { ...group, latest, items, unreadCount: group.unreadCount + back } : group;
  });
}

/**
 * The contract the Inbox screen builds on: repairs implements it in vrms/** (option A) as
 * `useVrmsInboxGrouped(userId, enabled)`, exported from vrms/screens/index.ts.
 */
export type VrmsGroupedInbox = {
  /** Loaded pages of `view=grouped&filter=all`, newest first; offline, the cached first page. */
  groups: VrmsInboxGroup[];
  hasMore: boolean;
  loading: boolean;
  loadingMore: boolean;
  /** This system's failure only (the screen shows it with Retry and keeps VMMS's rows). */
  error: string | null;
  /** True when `groups` came from the offline copy (`vrms_inbox_page`). */
  fromCache: boolean;
  /** `counts.unreadGroups`, for the tab badge (AC-1). */
  unreadGroups: number;
  refresh: () => Promise<void>;
  loadMore: () => Promise<void>;
  /** `PATCH /vrms/notifications/inbox/tickets/:ticketId/read`; optimistic (the Inbox moves the opened row out of New). */
  markTicketRead: (ticketId: string) => Promise<void>;
  /** Read all; resolves to the ids it took (unreadVrmsItemIds of the loaded pages). Online only. */
  markAllRead: () => Promise<string[]>;
  /** `PATCH /vrms/notifications/inbox/:id/unread` for each id. */
  undo: (ids: readonly string[]) => Promise<void>;
  /** The rest of a group past its newest 5 (`view=flat&ticketId=`), for the fold out. */
  loadGroupItems: (ticketId: string) => Promise<VrmsGroupItem[]>;
};

/** Short event name for a VRMS `type` (the 17 values), e.g. `ticket.sent_back` → "Sent back". */
export type VrmsEventName = (type: string) => string;

/** "What is true now" from the ticket cache when the ticket moved on, e.g. "Closed"; else null. */
export type VrmsNowTag = (ticketId: string, latest: VrmsGroupItem) => string | null;

import { useCallback, useMemo } from "react";

import { vrmsApi } from "../vrms/api/client";
import type { VrmsInboxItem } from "../vrms/logic/inboxMerge";
import { unreadVrmsItemIds, type VrmsGroupedInbox, type VrmsGroupItem, type VrmsInboxGroup } from "./inboxRows";

// STAND-IN until repairs ships useVrmsInboxGrouped (VRMS spec 0035 child 0002, task 8, option A):
// it groups today's flat VRMS inbox (useVrmsInbox) by ticket on the phone, so the Inbox screen
// runs on the final contract now. Delete this file when vrms/screens exports the real hook.

type FlatInbox = {
  items: VrmsInboxItem[];
  hasMore: boolean;
  loading: boolean;
  error: string | null;
  unreadCount: number;
  refresh: () => Promise<void>;
  loadMore: () => Promise<void>;
  markRead: (item: VrmsInboxItem) => Promise<void>;
  markAllRead: () => Promise<void>;
};

/** Groups flat items by ticket, newest first; an item with no ticket is its own group. */
export function groupFlatItems(items: VrmsInboxItem[]): VrmsInboxGroup[] {
  const byKey = new Map<string, VrmsGroupItem[]>();
  for (const item of items) {
    const key = item.repairTicketId ?? item.id;
    byKey.set(key, [...(byKey.get(key) ?? []), item]);
  }
  return [...byKey.entries()]
    .map(([key, list]) => {
      const sorted = [...list].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      const data = (sorted[0] as VrmsGroupItem).data ?? {};
      const plate = typeof data.plate === "string" ? data.plate : "";
      const repairNumber = typeof data.repairNumber === "string" ? data.repairNumber : "";
      return {
        key,
        ticket: sorted[0].repairTicketId ? { id: sorted[0].repairTicketId, repairNumber, plate } : null,
        latest: sorted[0],
        items: sorted.slice(0, 5),
        itemCount: sorted.length,
        unreadCount: sorted.filter((item) => !item.isRead).length,
      };
    })
    .sort((a, b) => Date.parse(b.latest.createdAt) - Date.parse(a.latest.createdAt));
}

export function useVrmsInboxGroupedStub(flat: FlatInbox): VrmsGroupedInbox {
  const groups = useMemo(() => groupFlatItems(flat.items), [flat.items]);
  const { markRead, markAllRead: flatMarkAll, refresh } = flat;

  const markTicketRead = useCallback(
    async (ticketId: string) => {
      const unread = flat.items.filter((item) => item.repairTicketId === ticketId && !item.isRead);
      await Promise.all(unread.map((item) => markRead(item)));
    },
    [flat.items, markRead],
  );

  const markAllRead = useCallback(async () => {
    const ids = unreadVrmsItemIds(groups);
    await flatMarkAll();
    return ids;
  }, [groups, flatMarkAll]);

  const undo = useCallback(
    async (ids: readonly string[]) => {
      await Promise.all(ids.map((id) => vrmsApi.patch(`/vrms/notifications/inbox/${id}/unread`)));
      await refresh();
    },
    [refresh],
  );

  const loadGroupItems = useCallback(
    async (ticketId: string) => flat.items.filter((item) => item.repairTicketId === ticketId),
    [flat.items],
  );

  return {
    groups,
    hasMore: flat.hasMore,
    loading: flat.loading,
    loadingMore: false,
    error: flat.error,
    fromCache: false,
    unreadGroups: groups.filter((group) => group.unreadCount > 0).length,
    refresh,
    loadMore: flat.loadMore,
    markTicketRead,
    markAllRead,
    undo,
    loadGroupItems,
  };
}

/** Short names for the VRMS types the stand-in knows; anything else shows the item's title. */
const EVENT_NAMES: Record<string, string> = {
  "ticket.assigned": "Assigned to you",
  "ticket.sent_back": "Sent back",
  "ticket.verified": "Verified",
  "ticket.for_verification": "To check",
  "ticket.reassigned": "Reassigned",
  "ticket.due_soon": "Due soon",
  "ticket.overdue": "Late",
};

export function vrmsEventNameStub(type: string, title: string): string {
  return EVENT_NAMES[type] ?? title;
}

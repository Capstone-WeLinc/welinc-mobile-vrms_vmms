import { useCallback, useEffect, useRef, useState } from 'react';

import { unreadVrmsItemIds, undoMarkAllLocally, type VrmsGroupedInbox, type VrmsGroupItem, type VrmsInboxGroup } from '../../services/inboxRows';
import { isOfflineError, vrmsApi } from '../api/client';
import { onTicketsChanged } from '../events';
import { appendGroups, cachedPageFor, nowTagFor, readTicketLocally, type CachedInboxPage } from '../logic/inboxGroups';
import { readCachedTickets, readMeta, writeMeta } from '../repositories/ticketCache';

// VRMS spec 0035 child 0002, task 8 (AC-31, AC-32): the VRMS half of the Inbox, one group per
// ticket. A good first page is kept for offline (`vrms_inbox_page`); reads are optimistic.

type GroupedPage = { groups: VrmsInboxGroup[]; nextCursor: string | null; counts: { total: number; unread: number; unreadGroups: number } };
type FlatPage = { items: VrmsGroupItem[]; nextCursor: string | null };

const URL = '/vrms/notifications/inbox';
const PAGE = 20;
const POLL_MS = 30_000;

// --- "What is true now" (vrmsNowTag): an in-memory copy of the cached tickets' status ---

const statusById = new Map<string, { status: string; statusChangedAt?: string | null }>();

async function primeStatuses(userId: string): Promise<void> {
  const rows = await readCachedTickets(userId).catch(() => []);
  statusById.clear();
  for (const { ticket } of rows) statusById.set(ticket.id, { status: ticket.status, statusChangedAt: ticket.statusChangedAt ?? null });
}

/** Synchronous, from the ticket cache the grouped hook keeps primed; null when not cached. */
export function vrmsNowTag(ticketId: string, latest: VrmsGroupItem): string | null {
  return nowTagFor(statusById.get(ticketId), latest);
}

export function useVrmsInboxGrouped(userId: string | undefined, enabled: boolean): VrmsGroupedInbox {
  const [groups, setGroups] = useState<VrmsInboxGroup[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [unreadGroups, setUnreadGroups] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const [, setStatusVersion] = useState(0);
  const current = useRef(userId);
  const busy = useRef(false);
  const groupsRef = useRef<VrmsInboxGroup[]>([]);

  useEffect(() => {
    groupsRef.current = groups;
  }, [groups]);

  const refresh = useCallback(async () => {
    if (!userId || !enabled || busy.current) return;
    busy.current = true;
    setLoading(true);
    try {
      const { data } = await vrmsApi.get<GroupedPage>(URL, { params: { view: 'grouped', filter: 'all', limit: PAGE } });
      if (current.current !== userId) return;
      setGroups(data.groups);
      setNextCursor(data.nextCursor);
      setUnreadGroups(data.counts.unreadGroups);
      setFromCache(false);
      setError(null);
      const page: CachedInboxPage = { userId, groups: data.groups, nextCursor: data.nextCursor, unreadGroups: data.counts.unreadGroups, savedAt: new Date().toISOString() };
      void writeMeta('vrms_inbox_page', page).catch(() => undefined);
    } catch (caught) {
      if (current.current !== userId) return;
      if (groupsRef.current.length === 0) {
        const cached = cachedPageFor(await readMeta<CachedInboxPage>('vrms_inbox_page').catch(() => null), userId);
        if (cached && current.current === userId) {
          setGroups(cached.groups);
          setNextCursor(null);
          setUnreadGroups(cached.unreadGroups);
          setFromCache(true);
        }
      }
      setError(isOfflineError(caught) ? 'You’re offline. Showing the last Repairs notifications.' : "Repairs notifications couldn't load. Pull down to retry.");
    } finally {
      busy.current = false;
      if (current.current === userId) setLoading(false);
    }
  }, [userId, enabled]);

  const loadMore = useCallback(async () => {
    if (!userId || !enabled || !nextCursor || busy.current || fromCache) return;
    busy.current = true;
    setLoadingMore(true);
    try {
      const { data } = await vrmsApi.get<GroupedPage>(URL, { params: { view: 'grouped', filter: 'all', limit: PAGE, cursor: nextCursor } });
      if (current.current !== userId) return;
      setGroups((loaded) => appendGroups(loaded, data.groups));
      setNextCursor(data.nextCursor);
      setUnreadGroups(data.counts.unreadGroups);
      setError(null);
    } catch {
      if (current.current === userId) setError("Older Repairs notifications couldn't load.");
    } finally {
      busy.current = false;
      if (current.current === userId) setLoadingMore(false);
    }
  }, [userId, enabled, nextCursor, fromCache]);

  useEffect(() => {
    current.current = userId;
    busy.current = false;
    // A new person never sees the last person's rows.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setGroups([]);
    setNextCursor(null);
    setUnreadGroups(0);
    setFromCache(false);
    setError(null);
    if (!userId || !enabled) return;
    const prime = () => void primeStatuses(userId).then(() => current.current === userId && setStatusVersion((v) => v + 1));
    prime();
    const stop = onTicketsChanged(prime);
    void refresh();
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => {
      stop();
      clearInterval(timer);
    };
  }, [userId, enabled, refresh]);

  const markTicketRead = useCallback(
    async (ticketId: string) => {
      const before = groupsRef.current;
      const group = before.find((one) => one.ticket?.id === ticketId);
      if (!group || group.unreadCount === 0) return;
      setGroups(readTicketLocally(before, ticketId, new Date().toISOString()));
      setUnreadGroups((count) => Math.max(0, count - 1));
      try {
        const { data } = await vrmsApi.patch<{ counts?: { unreadGroups: number } }>(`${URL}/tickets/${ticketId}/read`);
        if (current.current === userId && data?.counts) setUnreadGroups(data.counts.unreadGroups);
      } catch {
        // The row stays read on screen; the next refresh shows the server's truth.
      }
    },
    [userId],
  );

  const markAllRead = useCallback(async () => {
    const ids = unreadVrmsItemIds(groupsRef.current);
    await vrmsApi.patch(`${URL}/read-all`);
    if (current.current === userId) {
      const at = new Date().toISOString();
      const read = (item: VrmsGroupItem): VrmsGroupItem => (item.isRead ? item : { ...item, isRead: true, readAt: at });
      setGroups((loaded) => loaded.map((group) => ({ ...group, unreadCount: 0, latest: read(group.latest), items: group.items.map(read) })));
      setUnreadGroups(0);
    }
    return ids;
  }, [userId]);

  const undo = useCallback(
    async (ids: readonly string[]) => {
      await Promise.all(ids.map((id) => vrmsApi.patch(`${URL}/${id}/unread`)));
      if (current.current !== userId) return;
      const next = undoMarkAllLocally(groupsRef.current, ids);
      setGroups(next);
      setUnreadGroups(next.filter((group) => group.unreadCount > 0).length);
    },
    [userId],
  );

  const loadGroupItems = useCallback(async (ticketId: string) => {
    const items: VrmsGroupItem[] = [];
    let cursor: string | null = null;
    do {
      const { data }: { data: FlatPage } = await vrmsApi.get<FlatPage>(URL, { params: { view: 'flat', ticketId, limit: 100, ...(cursor ? { cursor } : {}) } });
      items.push(...data.items);
      cursor = data.nextCursor;
    } while (cursor && items.length < 500);
    return items;
  }, []);

  return { groups, hasMore: nextCursor !== null && !fromCache, loading, loadingMore, error, fromCache, unreadGroups, refresh, loadMore, markTicketRead, markAllRead, undo, loadGroupItems };
}

import { useCallback, useEffect, useRef, useState } from 'react';

import { unreadVrmsItemIds, undoMarkAllLocally, type VrmsGroupedInbox, type VrmsGroupItem, type VrmsInboxGroup } from '../../services/inboxRows';
import { isOfflineError, vrmsApi } from '../api/client';
import { onTicketOpened, onTicketsChanged, onVrmsDataCleared } from '../events';
import { appendGroups, cachedPageFor, keepLocalReads, nowTagFor, readAllLocally, readTicketLocally, refreshFirstPage, type CachedInboxPage } from '../logic/inboxGroups';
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
/** Whose statuses the map holds: a slow read for the last person never fills it for the next. */
let statusOwner: string | null = null;

/** Empties the map for a new owner (or none, signed out). */
export function resetVrmsStatuses(owner: string | null): void {
  statusOwner = owner;
  statusById.clear();
}
onVrmsDataCleared(() => resetVrmsStatuses(null));

async function primeStatuses(userId: string): Promise<void> {
  if (statusOwner !== userId) resetVrmsStatuses(userId);
  const rows = await readCachedTickets(userId).catch(() => []);
  if (statusOwner !== userId) return;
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
  const moreBusy = useRef(false);
  // Older pages are loaded past the first: a refresh keeps them and their cursor.
  const olderLoaded = useRef(false);
  const cursorRef = useRef<string | null>(null);
  const groupsRef = useRef<VrmsInboxGroup[]>([]);
  // AC-32: tickets read on this phone, kept until the server's answers show them read
  const localReads = useRef(new Map<string, string>());
  const unreadRef = useRef(0);

  /** A server page with this phone's reads on top; forgets the reads the server caught up with. */
  const withLocalReads = useCallback((page: VrmsInboxGroup[]) => {
    const kept = keepLocalReads(page, localReads.current);
    const ahead = new Set(kept.stillAhead);
    for (const group of page) {
      const id = group.ticket?.id;
      if (id && !ahead.has(id)) localReads.current.delete(id);
    }
    return kept;
  }, []);

  useEffect(() => {
    groupsRef.current = groups;
    cursorRef.current = nextCursor;
    unreadRef.current = unreadGroups;
  }, [groups, nextCursor, unreadGroups]);

  const refresh = useCallback(async () => {
    if (!userId || !enabled || busy.current) return;
    busy.current = true;
    setLoading(true);
    try {
      const { data } = await vrmsApi.get<GroupedPage>(URL, { params: { view: 'grouped', filter: 'all', limit: PAGE } });
      if (current.current !== userId) return;
      const keepOlder = olderLoaded.current && data.nextCursor !== null;
      const fresh = withLocalReads(data.groups);
      const next = refreshFirstPage(groupsRef.current, fresh.groups, keepOlder);
      groupsRef.current = next;
      setGroups(next);
      if (!keepOlder) {
        olderLoaded.current = false;
        setNextCursor(data.nextCursor);
      }
      setUnreadGroups(Math.max(0, data.counts.unreadGroups - fresh.forcedRead));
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
  }, [userId, enabled, withLocalReads]);

  const loadMore = useCallback(async () => {
    const cursor = cursorRef.current ?? nextCursor;
    if (!userId || !enabled || !cursor || moreBusy.current || fromCache) return;
    moreBusy.current = true;
    setLoadingMore(true);
    try {
      const { data } = await vrmsApi.get<GroupedPage>(URL, { params: { view: 'grouped', filter: 'all', limit: PAGE, cursor } });
      if (current.current !== userId) return;
      olderLoaded.current = true;
      const older = withLocalReads(data.groups);
      const next = appendGroups(groupsRef.current, older.groups);
      groupsRef.current = next;
      cursorRef.current = data.nextCursor;
      setGroups(next);
      setNextCursor(data.nextCursor);
      setUnreadGroups(Math.max(0, data.counts.unreadGroups - older.forcedRead));
      setError(null);
    } catch {
      if (current.current === userId) setError("Older Repairs notifications couldn't load.");
    } finally {
      moreBusy.current = false;
      if (current.current === userId) setLoadingMore(false);
    }
  }, [userId, enabled, nextCursor, fromCache, withLocalReads]);

  useEffect(() => {
    current.current = userId;
    busy.current = false;
    moreBusy.current = false;
    olderLoaded.current = false;
    localReads.current = new Map();
    // A new person never sees the last person's rows.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setGroups([]);
    setNextCursor(null);
    setUnreadGroups(0);
    setFromCache(false);
    setError(null);
    if (userId !== statusOwner) resetVrmsStatuses(userId && enabled ? userId : null);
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
      if (!userId || !enabled) return;
      const at = new Date().toISOString();
      const before = groupsRef.current;
      const group = before.find((one) => one.ticket?.id === ticketId);
      // Opened from a push or the Repairs list: the group may not be loaded; ask the server only
      // when something is unread somewhere
      if (group ? group.unreadCount === 0 : unreadRef.current === 0) return;
      localReads.current.set(ticketId, at);
      if (group) {
        const next = readTicketLocally(before, ticketId, at);
        groupsRef.current = next;
        setGroups(next);
        setUnreadGroups((count) => Math.max(0, count - 1));
      }
      try {
        const { data } = await vrmsApi.patch<{ counts?: { unreadGroups: number } }>(`${URL}/tickets/${ticketId}/read`);
        if (current.current === userId && data?.counts) setUnreadGroups(data.counts.unreadGroups);
      } catch {
        // The row stays read on screen; the next refresh shows the server's truth.
      }
    },
    [userId, enabled],
  );

  // AC-32: opening the ticket screen, however it was opened, marks its notifications read
  useEffect(() => onTicketOpened((ticketId) => void markTicketRead(ticketId)), [markTicketRead]);

  // Mark all as read shows at once; a failure puts the rows back and rejects (it needs a connection).
  const markAllRead = useCallback(async () => {
    const before = groupsRef.current;
    const unreadBefore = unreadGroups;
    const ids = unreadVrmsItemIds(before);
    const read = readAllLocally(before, new Date().toISOString());
    groupsRef.current = read;
    setGroups(read);
    setUnreadGroups(0);
    try {
      await vrmsApi.patch(`${URL}/read-all`);
    } catch (caught) {
      if (current.current === userId) {
        groupsRef.current = before;
        setGroups(before);
        setUnreadGroups(unreadBefore);
      }
      throw caught;
    }
    return ids;
  }, [userId, unreadGroups]);

  // Undo shows at once too; the server calls follow.
  const undo = useCallback(
    async (ids: readonly string[]) => {
      const next = undoMarkAllLocally(groupsRef.current, ids);
      groupsRef.current = next;
      setGroups(next);
      setUnreadGroups(next.filter((group) => group.unreadCount > 0).length);
      await Promise.all(ids.map((id) => vrmsApi.patch(`${URL}/${id}/unread`).catch(() => undefined)));
    },
    [],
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

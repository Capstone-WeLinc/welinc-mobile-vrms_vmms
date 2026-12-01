import { useCallback, useEffect, useRef, useState } from 'react';

import { vrmsApi } from '../api/client';
import type { VrmsInboxItem } from '../logic/inboxMerge';

// VRMS spec 0035, AC-15: VRMS's flat inbox, paged with its own cursor, beside VMMS's

type Page = {
  items: VrmsInboxItem[];
  nextCursor: string | null;
  counts: { total: number; unread: number };
};

const URL = '/vrms/notifications/inbox';
const PAGE = 30;
const POLL_MS = 30_000;

export function useVrmsInbox(userId: string | undefined) {
  const [items, setItems] = useState<VrmsInboxItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [counts, setCounts] = useState({ total: 0, unread: 0 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = useRef(userId);
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (!userId || busy.current) return;
    busy.current = true;
    setLoading(true);
    try {
      const { data } = await vrmsApi.get<Page>(URL, { params: { view: 'flat', limit: PAGE } });
      if (current.current !== userId) return;
      setItems(data.items);
      setNextCursor(data.nextCursor);
      setCounts(data.counts);
      setError(null);
    } catch {
      if (current.current === userId) setError("Repairs notifications couldn't load. Pull down to retry.");
    } finally {
      busy.current = false;
      if (current.current === userId) setLoading(false);
    }
  }, [userId]);

  const loadMore = useCallback(async () => {
    if (!userId || !nextCursor || busy.current) return;
    busy.current = true;
    try {
      const { data } = await vrmsApi.get<Page>(URL, {
        params: { view: 'flat', limit: PAGE, cursor: nextCursor },
      });
      if (current.current !== userId) return;
      setItems((list) => {
        const seen = new Set(list.map((item) => item.id));
        return [...list, ...data.items.filter((item) => !seen.has(item.id))];
      });
      setNextCursor(data.nextCursor);
      setCounts(data.counts);
      setError(null);
    } catch {
      if (current.current === userId) setError("Older Repairs notifications couldn't load.");
    } finally {
      busy.current = false;
    }
  }, [userId, nextCursor]);

  useEffect(() => {
    current.current = userId;
    busy.current = false;
    // A new person never sees the last person's items
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setItems([]);
    setNextCursor(null);
    setCounts({ total: 0, unread: 0 });
    setError(null);
    if (!userId) return;
    void refresh();
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [userId, refresh]);

  const markRead = useCallback(
    async (item: VrmsInboxItem) => {
      if (item.isRead) return;
      try {
        const { data } = await vrmsApi.patch<{ counts?: { total: number; unread: number } }>(
          `${URL}/${item.id}/read`,
        );
        if (current.current !== userId) return;
        const readAt = new Date().toISOString();
        setItems((list) => list.map((i) => (i.id === item.id ? { ...i, isRead: true, readAt } : i)));
        if (data?.counts) setCounts({ total: data.counts.total, unread: data.counts.unread });
        else setCounts((c) => ({ ...c, unread: Math.max(0, c.unread - 1) }));
      } catch {
        if (current.current === userId) setError("Couldn't mark it read. Try again.");
      }
    },
    [userId],
  );

  const markAllRead = useCallback(async () => {
    try {
      await vrmsApi.patch(`${URL}/read-all`);
      if (current.current !== userId) return;
      const readAt = new Date().toISOString();
      setItems((list) => list.map((i) => ({ ...i, isRead: true, readAt: i.readAt ?? readAt })));
      setCounts((c) => ({ ...c, unread: 0 }));
    } catch {
      if (current.current === userId) setError("Couldn't mark Repairs notifications read. Try again.");
    }
  }, [userId]);

  return {
    items,
    hasMore: nextCursor !== null,
    unreadCount: counts.unread,
    totalCount: counts.total,
    loading,
    error,
    refresh,
    loadMore,
    markRead,
    markAllRead,
  };
}

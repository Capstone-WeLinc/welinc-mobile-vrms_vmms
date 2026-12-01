import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { isOfflineError, vrmsApi, vrmsErrorMessage } from '../api/client';
import { PAGE_SIZE } from '../logic/cacheRules';
import {
  mineFetchedAt,
  pruneOtherOwners,
  readMine,
  saveMinePage,
} from '../repositories/ticketCache';
import type { TicketPage, TicketView } from '../types';

// VRMS spec 0035, AC-5 and AC-6: My tickets, read from the cache and refreshed when the tab
// opens, on pull, and when the app comes back to the foreground.
export function useMyTickets(userId: string) {
  const [tickets, setTickets] = useState<TicketView[]>([]);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const pageRef = useRef(1);
  const busy = useRef(false);

  const fetchPage = useCallback(
    async (page: number) => {
      const { data } = await vrmsApi.get<TicketPage>('/vrms/repairs', {
        params: { view: 'mine', page, limit: PAGE_SIZE },
      });
      const now = new Date().toISOString();
      await saveMinePage(userId, page, data.data, now);
      pageRef.current = page;
      setTotal(data.total);
      setFetchedAt(now);
      setTickets(await readMine(userId));
      setOffline(false);
      setError(null);
    },
    [userId],
  );

  const refresh = useCallback(
    async (pull = false) => {
      if (busy.current) return;
      busy.current = true;
      if (pull) setRefreshing(true);
      try {
        await fetchPage(1);
      } catch (failure) {
        if (isOfflineError(failure)) setOffline(true);
        else setError(vrmsErrorMessage(failure, 'Unable to load your tickets.'));
      } finally {
        busy.current = false;
        setRefreshing(false);
        setLoading(false);
      }
    },
    [fetchPage],
  );

  const loadMore = useCallback(async () => {
    if (busy.current || total === null || tickets.length >= total) return;
    busy.current = true;
    setLoadingMore(true);
    try {
      await fetchPage(pageRef.current + 1);
    } catch (failure) {
      if (isOfflineError(failure)) setOffline(true);
    } finally {
      busy.current = false;
      setLoadingMore(false);
    }
  }, [fetchPage, tickets.length, total]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        await pruneOtherOwners(userId);
        const [cached, at] = await Promise.all([readMine(userId), mineFetchedAt()]);
        if (!active) return;
        setTickets(cached);
        setFetchedAt(at);
        if (cached.length > 0) setLoading(false);
      } catch {
        // A cache failure only costs the offline copy; the server refresh still runs
      }
      if (active) void refresh();
    })();
    return () => {
      active = false;
    };
  }, [refresh, userId]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  return { tickets, fetchedAt, loading, refreshing, loadingMore, offline, error, refresh, loadMore };
}

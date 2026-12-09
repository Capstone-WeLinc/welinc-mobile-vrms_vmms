import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { isOfflineError, vrmsApi, vrmsErrorMessage } from '../api/client';
import { ticketsInGarage, type GarageRef } from '../logic/garagePick';
import { PAGE_SIZE, matchesSearch } from '../logic/cacheRules';
import {
  listFetchedAt,
  pruneOtherOwners,
  readList,
  saveListPage,
  type TicketList,
} from '../repositories/ticketCache';
import { onOutboxChange, syncNow } from '../sync/engine';
import { prefetchDetails } from '../sync/prefetch';
import type { TicketPage, TicketView } from '../types';

const ROUTES: Record<TicketList, { url: string; params: Record<string, string> }> = {
  mine: { url: '/vrms/repairs', params: { view: 'mine' } },
  history: { url: '/vrms/repairs/history', params: {} },
  signoff: { url: '/vrms/repairs', params: { view: 'signoff' } },
  done: { url: '/vrms/repairs', params: { view: 'done' } },
};

const FAILED: Record<TicketList, string> = {
  mine: 'Unable to load your tickets.',
  history: 'Unable to load your history.',
  signoff: 'Unable to load the jobs to check.',
  done: 'Unable to load your finished jobs.',
};

// VRMS spec 0035, AC-5, AC-6 and AC-14: My tickets and History, read from the cache and
// refreshed when the tab opens, on pull, and when the app comes back to the foreground.
// A History search asks the server and is not cached; offline it filters the cached copy.
/** `enabled` false: a list this person can't have (My tickets outside the roster answers 403). */
export function useTicketList(userId: string, list: TicketList, search = '', enabled = true, garage: GarageRef | null = null) {
  const garageId = garage?.id ?? null;
  const [tickets, setTickets] = useState<TicketView[]>([]);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const pageRef = useRef(1);
  // The server's answer arrived: a slower cache read must not replace it
  const gotServer = useRef(false);
  const startedAt = useRef(0);
  const busy = useRef(false);
  // The newest refresh wins: a search typed while an older answer is on its way drops that answer
  const latest = useRef(0);
  const term = search.trim();

  const fetchPage = useCallback(
    async (page: number, request: number) => {
      const route = ROUTES[list];
      const { data } = await vrmsApi.get<TicketPage>(route.url, {
        params: { ...route.params, page, limit: PAGE_SIZE, ...(term ? { search: term } : {}), ...(garageId && list === 'signoff' ? { garageId } : {}) },
      });
      if (request !== latest.current) return;
      pageRef.current = page;
      setTotal(data.total);
      setOffline(false);
      setError(null);
      // Shown at once: the cache write below shares the app's database with VMMS's sync, which
      // can hold it for seconds, so the list never waits for it
      gotServer.current = true;
      setTickets((current) => (page === 1 ? data.data : [...current, ...data.data]));
      setLoading(false);
      if (__DEV__ && page === 1 && list === 'mine') {
        console.log(`[repairs] list shown after ${Date.now() - startedAt.current} ms`);
      }
      // A search or a picked garage is not the whole list: the cached copy stays as it was
      if (term || garageId) return;
      const now = new Date().toISOString();
      setFetchedAt(now);
      try {
        await saveListPage(userId, list, page, data.data, now);
        // The cached copy adds this phone's waiting changes (child 0001, AC-3)
        const cached = await readList(userId, list);
        if (request === latest.current) setTickets(cached);
      } catch (failure) {
        // The server answered and the list shows: a failed cache write costs only the offline copy
        if (__DEV__) console.warn('[repairs] list cache write failed', failure);
        return;
      }
      // Child 0001, AC-1: the details follow in the background, so every ticket opens offline
      if (list === 'mine' || (list === 'done' && page === 1)) void prefetchDetails(userId).catch(() => undefined);
    },
    [garageId, list, term, userId],
  );

  const showCached = useCallback(async (force = false) => {
    const cached = await readList(userId, list);
    if (gotServer.current && !force) return cached.length;
    // A picked garage narrows the cached all-garages copy on the phone
    const inGarage = ticketsInGarage(cached, garage);
    setTickets(term ? inGarage.filter((ticket) => matchesSearch(ticket, term)) : inGarage);
    return inGarage.length;
  }, [garage, list, term, userId]);

  const refresh = useCallback(
    async (pull = false) => {
      const request = ++latest.current;
      if (!enabled) {
        setTickets([]);
        setError(null);
        setLoading(false);
        return;
      }
      busy.current = true;
      if (pull) {
        setRefreshing(true);
        // Child 0001, AC-4: a pull also sends what waits
        void syncNow(userId).catch(() => undefined);
      }
      try {
        await fetchPage(1, request);
      } catch (failure) {
        if (request !== latest.current) return;
        if (isOfflineError(failure)) {
          setOffline(true);
          await showCached(true).catch(() => 0);
        } else {
          setError(vrmsErrorMessage(failure, FAILED[list]));
        }
      } finally {
        if (request === latest.current) {
          busy.current = false;
          setRefreshing(false);
          setLoading(false);
        }
      }
    },
    [enabled, fetchPage, list, showCached, userId],
  );

  const loadMore = useCallback(async () => {
    if (busy.current || total === null || tickets.length >= total) return;
    busy.current = true;
    setLoadingMore(true);
    try {
      await fetchPage(pageRef.current + 1, latest.current);
    } catch (failure) {
      if (isOfflineError(failure)) setOffline(true);
    } finally {
      busy.current = false;
      setLoadingMore(false);
    }
  }, [fetchPage, tickets.length, total]);

  useEffect(() => {
    let active = true;
    gotServer.current = false;
    startedAt.current = Date.now();
    // The server is asked at once; the cached copy shows meanwhile if it comes first
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    if (!enabled) return;
    void (async () => {
      try {
        await pruneOtherOwners(userId);
        const [count, at] = await Promise.all([showCached(), listFetchedAt(list)]);
        if (!active || gotServer.current) return;
        setFetchedAt(at);
        if (count > 0) setLoading(false);
      } catch {
        // A cache failure only costs the offline copy
      }
    })();
    // Child 0001, AC-3: a queued or sent change updates the cards' Waiting to send marker
    const stop = onOutboxChange(() => {
      if (active) void showCached(true).catch(() => 0);
    });
    return () => {
      active = false;
      stop();
    };
  }, [enabled, list, refresh, showCached, userId]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  return { tickets, total, fetchedAt, loading, refreshing, loadingMore, offline, error, refresh, loadMore };
}

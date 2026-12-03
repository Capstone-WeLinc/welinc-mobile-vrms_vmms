import { useEffect, useMemo, useRef, useState } from 'react';

import { isOfflineError, vrmsApi } from '../api/client';
import { mergeServerDone, searchCache, type SearchResult } from '../logic/myTickets';
import { readCachedTickets } from '../repositories/ticketCache';
import type { TicketPage, TicketView } from '../types';

// VRMS spec 0035 child 0002, AC-12: the repairs search, apart from its screen so a search across
// systems can use it too.

export function useRepairsSearch(userId: string, offline: boolean, term: string): { result: SearchResult; serverOffline: boolean } {
  const [entries, setEntries] = useState<{ ticket: TicketView; lists: string[] }[]>([]);
  const [server, setServer] = useState<TicketView[]>([]);
  const [serverOffline, setServerOffline] = useState(false);
  const latest = useRef(0);

  useEffect(() => {
    void readCachedTickets(userId).then(setEntries).catch(() => undefined);
  }, [userId]);

  useEffect(() => {
    const trimmed = term.trim();
    const request = ++latest.current;
    if (trimmed.length < 2 || offline) return;
    const timer = setTimeout(() => {
      vrmsApi
        .get<TicketPage>('/vrms/repairs/history', { params: { search: trimmed, page: 1, limit: 20 } })
        .then(({ data }) => {
          if (request === latest.current) {
            setServer(data.data);
            setServerOffline(false);
          }
        })
        .catch((error: unknown) => {
          if (request === latest.current && isOfflineError(error)) setServerOffline(true);
        });
    }, 300);
    return () => clearTimeout(timer);
  }, [offline, term]);

  const result: SearchResult = useMemo(
    () =>
      mergeServerDone(searchCache(entries, term), term.trim().length >= 2 && !offline ? server : []),
    [entries, offline, server, term],
  );
  return { result, serverOffline };
}

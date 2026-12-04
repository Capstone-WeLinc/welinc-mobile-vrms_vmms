import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';

import { fetchSentBackIds } from '../api/endpoints';
import { isOfflineError } from '../api/client';
import { onTicketsChanged } from '../events';
import { toDoSections, waitingCards } from '../logic/myTickets';
import { repairTabs } from '../logic/permissions';
import { useVrmsSession } from '../session';
import { readCachedTickets } from '../repositories/ticketCache';
import type { TicketDetail } from '../types';
import { useTicketList } from './useTicketList';

// VRMS spec 0035 child 0002, K6: the Repairs tab's data. My tickets and Done come from the
// cache-first list hook; the sent back ids from `view=sentBack` (offline: an In progress ticket
// whose cached detail carries a send back); Waiting reads the cached details.

export function useRepairsHome(userId: string, refreshSignal: number) {
  const { permissions } = useVrmsSession();
  // Outside the roster (a chief who isn't a mechanic too) there is no My tickets: the server
  // answers 403, and only To check shows (AC-25)
  const inRoster = permissions?.inRoster !== false;
  const mine = useTicketList(userId, 'mine', '', inRoster);
  const done = useTicketList(userId, 'done', '', inRoster);
  const [sentBackIds, setSentBackIds] = useState<Set<string> | null>(null);
  const [details, setDetails] = useState<Map<string, TicketDetail>>(new Map());

  const readDetails = useCallback(async () => {
    const cached = await readCachedTickets(userId);
    setDetails(new Map(cached.filter((entry) => entry.hasDetail).map((entry) => [entry.ticket.id, entry.ticket as TicketDetail])));
  }, [userId]);

  const refreshExtras = useCallback(async () => {
    if (!inRoster) return;
    try {
      setSentBackIds(new Set(await fetchSentBackIds()));
    } catch (error) {
      if (!isOfflineError(error)) setSentBackIds((current) => current);
    }
  }, [inRoster]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the cache read and the server answer arrive later
    void readDetails().catch(() => undefined);
    void refreshExtras();
    const stop = onTicketsChanged(() => void readDetails().catch(() => undefined));
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshExtras();
    });
    return () => {
      stop();
      app.remove();
    };
  }, [readDetails, refreshExtras]);

  // AC-25: a VRMS push while the app is open refreshes the lists
  useEffect(() => {
    if (refreshSignal === 0) return;
    void mine.refresh();
    void done.refresh();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the cache read and the server answer arrive later
    void refreshExtras();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshSignal]);

  const effectiveSentBack = useMemo(() => {
    if (sentBackIds) return sentBackIds;
    const offlineGuess = new Set<string>();
    for (const ticket of mine.tickets) {
      if (ticket.status === 'IN_PROGRESS' && details.get(ticket.id)?.lastRejection) offlineGuess.add(ticket.id);
    }
    return offlineGuess;
  }, [details, mine.tickets, sentBackIds]);

  const sections = useMemo(() => toDoSections(mine.tickets, effectiveSentBack), [effectiveSentBack, mine.tickets]);
  const waiting = useMemo(() => waitingCards(mine.tickets, details, userId), [details, mine.tickets, userId]);

  const refreshAll = useCallback(async () => {
    // Each list keeps its own error and retry: one failing never stops the others
    await Promise.allSettled([mine.refresh(true), done.refresh(), refreshExtras()]);
  }, [done, mine, refreshExtras]);

  return {
    mine,
    done,
    sections,
    waiting,
    details,
    permissions,
    tabs: repairTabs(permissions),
    refreshAll,
  };
}

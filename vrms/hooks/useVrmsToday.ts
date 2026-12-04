import { isAxiosError } from 'axios';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { VrmsTodaySource } from '../../services/todayList';
import { isOfflineError, vrmsApi, vrmsErrorMessage } from '../api/client';
import { cachedPermissions, fetchSentBackIds, fetchTransferQueue } from '../api/endpoints';
import { onTicketsChanged } from '../events';
import { PAGE_SIZE } from '../logic/cacheRules';
import { showsToCheck, showsTransferQueue } from '../logic/permissions';
import { chiefSummary, sentBackIdsFrom, todayItems } from '../logic/today';
import { readCachedTickets, readList, readTransferQueue, saveListPage } from '../repositories/ticketCache';
import type { TicketDetail, TicketPage, TicketView, VrmsPermissions } from '../types';

// VRMS spec 0035 child 0002, AC-35 (D3): the Dashboard's Repairs rows. Read from the Repairs
// cache (so it works offline and needs no VRMS session around it), refreshed from the server on
// open and on retry; the cache's change signal redraws it whenever Repairs writes.

type CacheView = { mine: TicketView[]; details: Map<string, TicketDetail>; signoff: number; transfers: number; permissions: VrmsPermissions | null };

const EMPTY: CacheView = { mine: [], details: new Map(), signoff: 0, transfers: 0, permissions: null };

async function readCache(userId: string): Promise<CacheView> {
  const [mine, cached, queue, permissions] = await Promise.all([readList(userId, 'mine'), readCachedTickets(userId), readTransferQueue(userId).catch(() => null), cachedPermissions().catch(() => null)]);
  return {
    mine,
    details: new Map(cached.filter((row) => row.hasDetail).map((row) => [row.ticket.id, row.ticket as TicketDetail])),
    signoff: cached.filter((row) => row.lists.includes('signoff')).length,
    transfers: queue?.waitingCount ?? 0,
    permissions,
  };
}

export function useVrmsToday(userId: string | undefined, enabled: boolean): VrmsTodaySource {
  const [cache, setCache] = useState<CacheView>(EMPTY);
  const [serverSentBack, setServerSentBack] = useState<ReadonlySet<string> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const current = useRef(userId);

  const load = useCallback(async () => {
    if (!userId || !enabled) return;
    const view = await readCache(userId).catch(() => null);
    if (view && current.current === userId) setCache(view);
  }, [userId, enabled]);

  const fetchServer = useCallback(async () => {
    if (!userId || !enabled) return;
    try {
      const permissions = await cachedPermissions().catch(() => null);
      const save = async (list: 'mine' | 'signoff') => {
        const { data } = await vrmsApi.get<TicketPage>('/vrms/repairs', { params: { view: list, page: 1, limit: PAGE_SIZE } });
        await saveListPage(userId, list, 1, data.data, new Date().toISOString());
      };
      // Outside the roster My tickets answers 403: a chief who isn't a mechanic too has only To check
      const inRoster = permissions?.inRoster !== false;
      const [ids] = await Promise.all([
        inRoster ? fetchSentBackIds() : Promise.resolve([] as string[]),
        // Before the keys are first saved: a 403 here means the same, so it costs only My tickets
        inRoster ? save('mine').catch((failure: unknown) => { if (!isAxiosError(failure) || failure.response?.status !== 403) throw failure; }) : Promise.resolve(),
        showsToCheck(permissions) ? save('signoff') : Promise.resolve(),
        showsTransferQueue(permissions) ? fetchTransferQueue(userId) : Promise.resolve(),
      ]);
      if (current.current !== userId) return;
      setServerSentBack(new Set(ids));
      setError(null);
      await load();
    } catch (caught) {
      if (current.current !== userId) return;
      // Offline the cached rows stand; a real failure shows only when there is nothing to show.
      setError(isOfflineError(caught) ? null : vrmsErrorMessage(caught, "Repairs couldn't load."));
    }
  }, [userId, enabled, load]);

  useEffect(() => {
    current.current = userId;
    // A new person never sees the last person's rows.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCache(EMPTY);
    setServerSentBack(null);
    setError(null);
    if (!userId || !enabled) return;
    void load();
    void fetchServer();
    return onTicketsChanged(() => void load());
  }, [userId, enabled, load, fetchServer]);

  const items = useMemo(() => todayItems(cache.mine, sentBackIdsFrom(serverSentBack, cache.mine, cache.details)), [cache, serverSentBack]);
  const chief = useMemo(
    () => chiefSummary(showsToCheck(cache.permissions), cache.signoff, showsTransferQueue(cache.permissions) ? cache.transfers : 0),
    [cache],
  );
  const retry = useCallback(() => void fetchServer(), [fetchServer]);

  return { items: enabled ? items : [], chief: enabled ? chief : null, error: enabled && items.length === 0 ? error : null, retry };
}

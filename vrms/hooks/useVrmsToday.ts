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

/** `chiefError`: To check's part failed on its own (its cached counts still show); retry loads both. */
export function useVrmsToday(userId: string | undefined, enabled: boolean): VrmsTodaySource & { chiefError: string | null } {
  const [cache, setCache] = useState<CacheView>(EMPTY);
  const [serverSentBack, setServerSentBack] = useState<ReadonlySet<string> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chiefError, setChiefError] = useState<string | null>(null);
  const current = useRef(userId);

  const load = useCallback(async () => {
    if (!userId || !enabled) return;
    const view = await readCache(userId).catch(() => null);
    if (view && current.current === userId) setCache(view);
  }, [userId, enabled]);

  // Each part loads on its own: a failed To check never empties your own rows, and the reverse
  const fetchServer = useCallback(async () => {
    if (!userId || !enabled) return;
    const permissions = await cachedPermissions().catch(() => null);
    const save = async (list: 'mine' | 'signoff') => {
      const { data } = await vrmsApi.get<TicketPage>('/vrms/repairs', { params: { view: list, page: 1, limit: PAGE_SIZE } });
      // The server answered: a failed cache write keeps the last copy, it is not a load failure
      await saveListPage(userId, list, 1, data.data, new Date().toISOString()).catch((failure: unknown) => {
        if (__DEV__) console.warn('[repairs] today cache write failed', failure);
      });
    };
    // Outside the roster My tickets answers 403: a chief who isn't a mechanic too has only To check
    const inRoster = permissions?.inRoster !== false;
    const mine = async () => {
      const [ids] = await Promise.all([
        inRoster ? fetchSentBackIds() : Promise.resolve([] as string[]),
        // Before the keys are first saved: a 403 here means the same, so it costs only My tickets
        inRoster ? save('mine').catch((failure: unknown) => { if (!isAxiosError(failure) || failure.response?.status !== 403) throw failure; }) : Promise.resolve(),
      ]);
      return ids;
    };
    const check = () => Promise.all([showsToCheck(permissions) ? save('signoff') : Promise.resolve(), showsTransferQueue(permissions) ? fetchTransferQueue(userId) : Promise.resolve()]);
    const [own, chief] = await Promise.allSettled([mine(), check()]);
    if (current.current !== userId) return;
    // Offline the cached rows stand; a real failure shows on its own part only
    const failure = (result: PromiseSettledResult<unknown>, text: string) =>
      result.status === 'rejected' && !isOfflineError(result.reason) ? vrmsErrorMessage(result.reason, text) : null;
    if (own.status === 'fulfilled') setServerSentBack(new Set(own.value));
    setError(failure(own, "Repairs couldn't load."));
    setChiefError(failure(chief, "To check couldn't load."));
    await load();
  }, [userId, enabled, load]);

  useEffect(() => {
    current.current = userId;
    // A new person never sees the last person's rows.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCache(EMPTY);
    setServerSentBack(null);
    setError(null);
    setChiefError(null);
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

  return { items: enabled ? items : [], chief: enabled ? chief : null, error: enabled && items.length === 0 ? error : null, chiefError: enabled ? chiefError : null, retry };
}

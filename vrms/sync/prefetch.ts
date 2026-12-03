import { vrmsApi } from '../api/client';
import { prefetchTransferOptions } from '../api/endpoints';
import { idsNeedingDetail, saveDetail } from '../repositories/ticketCache';
import type { TicketDetail } from '../types';
import { runLimited } from './runLimited';

// VRMS spec 0035 child 0001, AC-1: after a My tickets refresh, every listed ticket whose cached
// detail is missing or older than the list gets its detail, so it opens offline.

export const PREFETCH_LIMIT = 50;
export const PREFETCH_PARALLEL = 4;

let running: Promise<unknown> | null = null;

/** One prefetch at a time; a second call while one runs joins it. */
export function prefetchDetails(ownerUserId: string): Promise<unknown> {
  if (running) return running;
  running = (async () => {
    await prefetchTransferOptions().catch(() => undefined);
    const ids = await idsNeedingDetail(ownerUserId, PREFETCH_LIMIT);
    return runLimited(ids, PREFETCH_PARALLEL, async (id) => {
      const { data } = await vrmsApi.get<TicketDetail>(`/vrms/repairs/${id}`);
      await saveDetail(ownerUserId, data);
    });
  })().finally(() => {
    running = null;
  });
  return running;
}

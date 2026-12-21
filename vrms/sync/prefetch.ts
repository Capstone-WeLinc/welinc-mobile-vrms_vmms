import { sessionEpoch } from '../../services/mobileAuthRefresh';
import { vrmsApi } from '../api/client';
import { prefetchHoldReasons, prefetchKnowledgeEntries, prefetchTransferOptions } from '../api/endpoints';
import { keepPhotoFiles } from '../repositories/photoFiles';
import { idsNeedingDetail, saveDetail, writeMeta } from '../repositories/ticketCache';
import type { TicketDetail } from '../types';
import { runLimited } from './runLimited';

// VRMS spec 0035 child 0001, AC-1: after a My tickets refresh, every listed ticket whose cached
// detail is missing or older than the list gets its detail, so it opens offline.

export const PREFETCH_LIMIT = 50;
export const PREFETCH_PARALLEL = 4;

let running: Promise<unknown> | null = null;

const PHOTO_STATUSES = ['ASSIGNED', 'IN_PROGRESS', 'ON_HOLD', 'FOR_VERIFICATION'];
const PHOTO_KINDS = ['VEHICLE_PHOTO', 'PROOF'];

type PhotoItem = { id: string; kind: string; url: string; thumbnailUrl: string | null };

/** The ticket's photo list as `useTicketPhotos` keeps it, with a saved copy of each photo. */
async function keepTicketPhotos(id: string, signedOut: () => boolean): Promise<void> {
  const { data } = await vrmsApi.get<{ items: PhotoItem[]; can: { addFiles: boolean } }>(`/vrms/repairs/${id}/attachments`);
  if (signedOut()) return;
  const items = data.items.filter((item) => PHOTO_KINDS.includes(item.kind));
  await writeMeta(`vrms_photos_${id}`, { items, canAdd: data.can.addFiles, fetchedAt: new Date().toISOString() });
  await keepPhotoFiles(items);
}

/** One prefetch at a time; a second call while one runs joins it. */
export function prefetchDetails(ownerUserId: string): Promise<unknown> {
  if (running) return running;
  // An answer that lands after sign out is not saved: it would outlive the person on this phone
  const epoch = sessionEpoch();
  const signedOut = () => sessionEpoch() !== epoch;
  running = (async () => {
    await prefetchTransferOptions().catch(() => undefined);
    await prefetchHoldReasons().catch(() => undefined);
    const ids = await idsNeedingDetail(ownerUserId, PREFETCH_LIMIT);
    await runLimited(ids, PREFETCH_PARALLEL, async (id) => {
      if (signedOut()) return;
      const { data } = await vrmsApi.get<TicketDetail>(`/vrms/repairs/${id}`);
      if (signedOut()) return;
      await saveDetail(ownerUserId, data);
      // QA (offline photos): a job not yet finished keeps its photos too, so it opens and starts offline
      if (PHOTO_STATUSES.includes(data.status)) await keepTicketPhotos(id, signedOut).catch(() => undefined);
    });
    // Child 0002, AC-24: the known fixes those tickets link, so they open offline too
    if (!signedOut()) await prefetchKnowledgeEntries(ownerUserId);
  })().finally(() => {
    running = null;
  });
  return running;
}

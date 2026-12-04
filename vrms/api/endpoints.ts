import { isAxiosError } from 'axios';

import type { PickPerson } from '../logic/forms';
import { permissionsChanged } from '../logic/permissions';
import {
  dropKnowledgeEntry,
  entryIdsNeedingCopy,
  readMeta,
  saveKnowledgeEntry,
  saveTransferQueue,
  writeMeta,
} from '../repositories/ticketCache';
import { runLimited } from '../sync/runLimited';
import type { KnowledgeEntryDetail, TicketPage, TransferQueue, VrmsPermissions } from '../types';
import { vrmsApi } from './client';

// VRMS spec 0035 child 0002: the reads the redesigned Repairs tab adds, each writing the cache
// copy the screens show offline.

/** AC-4: read at sign in and on each return to the foreground. Answers whether `version` moved. */
export async function refreshPermissions(): Promise<{ permissions: VrmsPermissions; changed: boolean }> {
  const { data } = await vrmsApi.get<VrmsPermissions>('/vrms/permissions/me');
  const before = await readMeta<VrmsPermissions>('vrms_permissions');
  await writeMeta('vrms_permissions', data);
  return { permissions: data, changed: permissionsChanged(before, data) };
}

export function cachedPermissions(): Promise<VrmsPermissions | null> {
  return readMeta<VrmsPermissions>('vrms_permissions');
}

/** AC-7: the ids of the caller's sent back tickets (fetched beside `view=mine`). */
export async function fetchSentBackIds(): Promise<string[]> {
  const { data } = await vrmsApi.get<TicketPage>('/vrms/repairs', { params: { view: 'sentBack', limit: 100 } });
  return data.data.map((ticket) => ticket.id);
}

/** AC-24: one known fix, kept on the phone with its ticket. A 404 drops the copy and answers null. */
export async function fetchKnowledgeEntry(ownerUserId: string, id: string): Promise<KnowledgeEntryDetail | null> {
  try {
    const { data } = await vrmsApi.get<KnowledgeEntryDetail>(`/vrms/knowledge/entries/${id}`);
    await saveKnowledgeEntry(ownerUserId, data);
    return data;
  } catch (error) {
    if (isAxiosError(error) && error.response?.status === 404) {
      await dropKnowledgeEntry(ownerUserId, id);
      return null;
    }
    throw error;
  }
}

/** AC-24: after the detail prefetch, every linked known fix without a copy gets one. */
export async function prefetchKnowledgeEntries(ownerUserId: string): Promise<void> {
  const ids = await entryIdsNeedingCopy(ownerUserId);
  await runLimited(ids, 4, async (id) => {
    await fetchKnowledgeEntry(ownerUserId, id);
  });
}

/** AC-25: the chief's transfer queue, replacing the cached copy. */
export async function fetchTransferQueue(ownerUserId: string): Promise<TransferQueue> {
  const { data } = await vrmsApi.get<TransferQueue>('/vrms/transfer-requests');
  // The server's answer stands even when the offline copy can't be written
  await saveTransferQueue(ownerUserId, data).catch(() => undefined);
  return data;
}

/** AC-21: what the transfer form offers, kept on the phone so a request can be written offline. */
export type TransferOptions = { reasons: { id: string; name: string }[]; people: PickPerson[]; savedAt: string };

export async function fetchTransferOptions(): Promise<TransferOptions> {
  const [reasons, people] = await Promise.all([
    vrmsApi.get<TransferOptions['reasons']>('/vrms/lookups/transfer_reason').then((res) => res.data),
    // The people are optional on the form: without them the last saved list stays
    vrmsApi.get<PickPerson[]>('/vrms/mechanics/available').then((res) => res.data).catch(() => null),
  ]);
  const saved = people ? null : await readTransferOptions();
  const options = { reasons, people: people ?? saved?.people ?? [], savedAt: new Date().toISOString() };
  await writeMeta('vrms_transfer_options', options).catch(() => undefined);
  return options;
}

export function readTransferOptions(): Promise<TransferOptions | null> {
  return readMeta<TransferOptions>('vrms_transfer_options').catch(() => null);
}

const OPTIONS_FRESH_MS = 12 * 60 * 60 * 1000;

/** After a My tickets refresh, so the form opens offline even if it was never opened before. */
export async function prefetchTransferOptions(now: Date = new Date()): Promise<void> {
  const saved = await readTransferOptions();
  if (saved && now.getTime() - new Date(saved.savedAt).getTime() < OPTIONS_FRESH_MS) return;
  await fetchTransferOptions();
}

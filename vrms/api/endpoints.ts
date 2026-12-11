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
import type { KnowledgeEntryDetail, KnownFixRow, KnownFixSystem, TicketDetail, TicketPage, TransferQueue, VrmsPermissions } from '../types';
import type { HoldReasonOption } from '../logic/hold';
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

export type KnownFixQuery = { q?: string; issueId?: string; system?: string };
export type FixOffer = { entryId: string; rank: number; source: 'WORD_SEARCH'; surface: 'PHONE' };

/**
 * Spec 0044 AC-45: Active fixes only. Typed words or an issue's text go to `/search`; with
 * neither, the library's own list, most used first.
 */
export async function fetchKnownFixes({ q, issueId, system }: KnownFixQuery): Promise<KnownFixRow[]> {
  const words = q?.trim();
  const { data } =
    words || issueId
      ? await vrmsApi.get<{ data: KnownFixRow[] }>('/vrms/knowledge/search', {
          params: { ...(words ? { q: words } : { issueId }), ...(system ? { system } : {}) },
        })
      : await vrmsApi.get<{ data: KnownFixRow[] }>('/vrms/knowledge/entries', {
          params: { sort: 'used', ...(system ? { categoryId: system } : {}) },
        });
  return data.data;
}

export async function fetchFixSystems(): Promise<KnownFixSystem[]> {
  const { data } = await vrmsApi.get<KnownFixSystem[]>('/vrms/knowledge/categories');
  return data;
}

/** Spec 0044 AC-38: the matches shown for an issue. The server drops them for anyone else. */
export async function recordOffers(issueId: string, offers: FixOffer[]): Promise<void> {
  if (!offers.length) return;
  await vrmsApi.post('/vrms/knowledge/offers', { issueId, offers });
}

/** Spec 0044 AC-37: Use this fix. Needs a connection; answers the ticket as it now is. */
export async function linkKnownFix(ticketId: string, issueId: string, knowledgeEntryId: string, lastUpdatedAt: string): Promise<TicketDetail> {
  const { data } = await vrmsApi.patch<TicketDetail>(`/vrms/repairs/${ticketId}/issues/${issueId}/knowledge`, { knowledgeEntryId, lastUpdatedAt });
  return data;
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

// Spec 0049, AC-22: the hold reasons, kept for the Put on hold form offline. `code` may be absent
// from an older server; logic/hold.ts reads the built in names then.
export type HoldReasons = { reasons: HoldReasonOption[]; savedAt: string };

export async function fetchHoldReasons(): Promise<HoldReasons> {
  const { data } = await vrmsApi.get<HoldReasonOption[]>('/vrms/lookups/hold_reason');
  const saved = { reasons: data, savedAt: new Date().toISOString() };
  await writeMeta('vrms_hold_reasons', saved).catch(() => undefined);
  return saved;
}

export function readHoldReasons(): Promise<HoldReasons | null> {
  return readMeta<HoldReasons>('vrms_hold_reasons').catch(() => null);
}

/** Beside the transfer options, so Put on hold opens offline. */
export async function prefetchHoldReasons(now: Date = new Date()): Promise<void> {
  const saved = await readHoldReasons();
  if (saved && now.getTime() - new Date(saved.savedAt).getTime() < OPTIONS_FRESH_MS) return;
  await fetchHoldReasons();
}

import { holdsFromOnHoldView, type HoldToDecideItem } from '../logic/hold';
import type { TicketDetail, TicketPage } from '../types';
import { vrmsApi } from './client';

// VRMS spec 0049, AC-23: the chief's hold decisions, sent directly (online only, never queued).

/**
 * The undecided holds, open or ended, the caller may decide. `GET /vrms/holds/to-decide` lists
 * them; a server without it (404) falls back on the On hold list's undecided rows, which misses
 * holds that ended before anyone decided.
 */
export async function fetchHoldsToDecide(garageId: string | null): Promise<HoldToDecideItem[]> {
  const params = garageId ? { garageId } : {};
  try {
    const { data } = await vrmsApi.get<HoldToDecideItem[]>('/vrms/holds/to-decide', { params });
    return data;
  } catch (error) {
    if ((error as { response?: { status?: number } }).response?.status !== 404) throw error;
    const { data } = await vrmsApi.get<TicketPage>('/vrms/repairs', { params: { view: 'onhold', limit: 100, ...params } });
    return holdsFromOnHoldView(data.data);
  }
}

export async function confirmHold(ticketId: string, holdId: string, lastUpdatedAt: string): Promise<TicketDetail> {
  const { data } = await vrmsApi.post<TicketDetail>(`/vrms/repairs/${ticketId}/holds/${holdId}/confirm`, { lastUpdatedAt });
  return data;
}

export async function rejectHold(ticketId: string, holdId: string, body: { reason: string; lastUpdatedAt: string }): Promise<TicketDetail> {
  const { data } = await vrmsApi.post<TicketDetail>(`/vrms/repairs/${ticketId}/holds/${holdId}/reject`, { reason: body.reason.trim(), lastUpdatedAt: body.lastUpdatedAt });
  return data;
}

import type { OutsourceJob, TicketDetail } from '../types';
import { vrmsApi } from './client';

// Spec 0038, 0004 AC-43 and AC-45: the outside shop cost decisions (the web's outsourceApi.ts).
// Online only; both answer the ticket and the job.

type Answer = { ticket: TicketDetail; job: OutsourceJob };

export async function approveShopJob(ticketId: string, lastUpdatedAt: string): Promise<Answer> {
  const { data } = await vrmsApi.post<Answer>(`/vrms/repairs/${encodeURIComponent(ticketId)}/outsource/approve`, { lastUpdatedAt });
  return data;
}

export async function returnShopJob(ticketId: string, reason: string, lastUpdatedAt: string): Promise<Answer> {
  const { data } = await vrmsApi.post<Answer>(`/vrms/repairs/${encodeURIComponent(ticketId)}/outsource/return`, { reason: reason.trim(), lastUpdatedAt });
  return data;
}

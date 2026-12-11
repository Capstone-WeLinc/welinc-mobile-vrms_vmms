import type { TicketDetail } from '../types';
import { vrmsApi } from './client';

// Spec 0029 (child 0003), AC-19: BMS expedite requests, answered behind `integration.respond`
// (the web's lib/api/expediteApi.ts). Online only; each answers the ticket.

export async function acceptExpedite(requestId: string, body: { priority: string; updatedAt: string }): Promise<TicketDetail> {
  const { data } = await vrmsApi.post<TicketDetail>(`/vrms/expedite-requests/${encodeURIComponent(requestId)}/accept`, body);
  return data;
}

export async function declineExpedite(requestId: string, reason: string): Promise<TicketDetail> {
  const { data } = await vrmsApi.post<TicketDetail>(`/vrms/expedite-requests/${encodeURIComponent(requestId)}/decline`, { reason: reason.trim() });
  return data;
}

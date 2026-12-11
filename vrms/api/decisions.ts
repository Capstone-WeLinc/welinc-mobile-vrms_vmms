import { vrmsApi } from './client';
import type { RosterRow } from '../logic/decisions';
import type { TicketDetail } from '../types';

// VRMS spec 0035 child 0002, AC-29: the chief's transfer decisions, sent directly (online only).

export async function fetchRoster(garageId: string | null = null): Promise<RosterRow[]> {
  const { data } = await vrmsApi.get<RosterRow[]>('/vrms/mechanics/roster', { params: garageId ? { garageId } : {} });
  return data;
}

export async function approveTransfer(requestId: string, replacementMechanicId: string | null): Promise<void> {
  await vrmsApi.post(`/vrms/transfer-requests/${requestId}/approve`, replacementMechanicId ? { replacementMechanicId } : {});
}

export async function rejectTransfer(requestId: string, reason: string): Promise<void> {
  await vrmsApi.post(`/vrms/transfer-requests/${requestId}/reject`, { reason: reason.trim() });
}

/** Status, code and message of a failed call (status null when there was no answer). */
export function failureParts(error: unknown): { status: number | null; code: string | null; message: string | null } {
  const response = (error as { response?: { status?: number; data?: { code?: string; message?: string | string[] } } }).response;
  if (!response?.status) return { status: null, code: null, message: null };
  const message = response.data?.message;
  return { status: response.status, code: response.data?.code ?? null, message: Array.isArray(message) ? (message[0] ?? null) : (message ?? null) };
}

/** The chief's Reassign: the ticket's whole mechanic list becomes the one person picked. */
export async function reassignTicket(ticketId: string, body: { mechanics: { id: string }[]; lastUpdatedAt: string }): Promise<TicketDetail> {
  const { data } = await vrmsApi.put<TicketDetail>(`/vrms/repairs/${ticketId}/assignments`, body);
  return data;
}

/** The chief's Move due date, with the reason the mechanics and the history see. */
export async function moveDueDate(ticketId: string, body: { dueAt: string; reason: string; lastUpdatedAt: string }): Promise<TicketDetail> {
  const { data } = await vrmsApi.put<TicketDetail>(`/vrms/repairs/${ticketId}/due-date`, body);
  return data;
}

/** QA (chief costs): the web's PATCH /vrms/repairs/:id/costs (ticket.costs.edit). */
export async function updateCosts(ticketId: string, body: Record<string, unknown>): Promise<TicketDetail> {
  const { data } = await vrmsApi.patch<TicketDetail>(`/vrms/repairs/${ticketId}/costs`, body);
  return data;
}

/** Spec 0030, AC-9: the date a reset would set now (the web's preview). */
export type AutomaticDuePreview = {
  dueAt: string;
  source: 'PRIORITY' | 'ISSUE_TYPE';
  priorityHours: number;
  issueHours: number;
  escalated: boolean;
};

export async function automaticDueDate(ticketId: string): Promise<AutomaticDuePreview> {
  const { data } = await vrmsApi.get<AutomaticDuePreview>(`/vrms/repairs/${ticketId}/due-date/automatic`);
  return data;
}

/** Spec 0030, AC-9: a hand set date back to the automatic one, with a reason (as the web). */
export async function resetDueDate(ticketId: string, body: { reason: string; lastUpdatedAt: string }): Promise<TicketDetail> {
  const { data } = await vrmsApi.post<TicketDetail>(`/vrms/repairs/${ticketId}/due-date/automatic`, body);
  return data;
}

/** Child 0002, AC-42: the chief's check of one issue; null clears it. Online only, never queued. */
export async function saveIssueReview(ticketId: string, issueId: string, body: { mark: 'GOOD' | 'NOT_FIXED' | null; lastUpdatedAt: string }): Promise<void> {
  await vrmsApi.put(`/vrms/repairs/${ticketId}/issues/${issueId}/review`, body);
}

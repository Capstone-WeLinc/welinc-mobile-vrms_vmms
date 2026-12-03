import { vrmsApi } from './client';
import type { RosterRow } from '../logic/decisions';

// VRMS spec 0035 child 0002, AC-29: the chief's transfer decisions, sent directly (online only).

export async function fetchRoster(): Promise<RosterRow[]> {
  const { data } = await vrmsApi.get<RosterRow[]>('/vrms/mechanics/roster');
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

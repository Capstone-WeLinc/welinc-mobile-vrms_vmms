import type { VrmsPermissions } from '../types';
import { formatCalendarDay } from './format';
import { hasKey } from './permissions';

// Spec 0029 (child 0003), AC-18 and AC-19: BMS asks to speed up a repair. The phone shows the
// requests on the ticket; someone with `integration.respond` accepts (a new priority) or declines
// (with a reason). As the web's features/repair/lib/expedite.ts.

export const PRIORITIES = [
  { id: 'LOW', name: 'Low' },
  { id: 'MEDIUM', name: 'Medium' },
  { id: 'HIGH', name: 'High' },
  { id: 'CRITICAL', name: 'Critical' },
] as const;
export type Priority = (typeof PRIORITIES)[number]['id'];

export const DECLINE_MIN = 5;
export const DECLINE_MAX = 500;

/** The web hides Accept and Decline without this key; the server refuses them too. */
export function canRespondToExpedite(permissions: VrmsPermissions | null): boolean {
  return hasKey(permissions, 'integration.respond');
}

/** Accept starts one step above the ticket's priority, never above Critical. */
export function stepUpPriority(priority: string): Priority {
  const at = PRIORITIES.findIndex((one) => one.id === priority);
  // A priority the phone doesn't know: Medium, never a guess upward
  if (at < 0) return 'MEDIUM';
  return PRIORITIES[Math.min(at + 1, PRIORITIES.length - 1)]!.id;
}

/**
 * The accept body: the picked priority and the ticket as loaded. The phone never sends `dueAt`
 * here, so accepting keeps the due date; Move due date changes it on its own.
 */
export function acceptExpediteBody(priority: Priority, ticket: { updatedAt: string }) {
  return { priority, updatedAt: ticket.updatedAt };
}

export function declineReasonError(reason: string): string | null {
  const length = reason.trim().length;
  if (length < DECLINE_MIN) return `Say why in at least ${DECLINE_MIN} characters`;
  if (length > DECLINE_MAX) return `Keep it to ${DECLINE_MAX} characters`;
  return null;
}

/** The card's title: who asks, and for how many Job Orders. */
export function expediteTitle(count: number): string {
  return count === 1 ? 'BMS asks to speed up this repair' : `BMS asks to speed up this repair for ${count} Job Orders`;
}

/** "JO-1042, needed by Dec 1" or just the Job Order. */
export function expediteLine(request: { jobOrderNumber: string; neededBy: string | null }): string {
  const day = formatCalendarDay(request.neededBy);
  return day ? `${request.jobOrderNumber}, needed by ${day}` : request.jobOrderNumber;
}

export type ExpediteOutcome = { kind: 'refresh' | 'show'; message: string };

/** A refused answer: already answered or a changed ticket reloads; anything else shows. */
export function expediteFailure(status: number | null, code: string | null, message: string | null, jobOrderNumber: string): ExpediteOutcome {
  if (status === null) return { kind: 'show', message: 'Decisions need a connection' };
  if (code === 'EXPEDITE_ALREADY_DECIDED') return { kind: 'refresh', message: `${jobOrderNumber} was already answered` };
  if (status === 409) return { kind: 'refresh', message: 'This ticket changed. It has been reloaded.' };
  return { kind: 'show', message: message ?? 'That didn’t go through. Try again.' };
}

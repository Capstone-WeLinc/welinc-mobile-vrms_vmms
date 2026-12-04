import type { TicketDetail } from '../types';
import { firstName } from './format';

// VRMS spec 0035 child 0002, the chief's decisions (AC-27 to AC-30). Online only: they never go
// through the outbox, so a refusal answers at once.

export type RosterRow = {
  mechanicId: string;
  name: string;
  isActive: boolean;
  assignable: boolean;
  total: number;
  occupied: boolean;
};

/** AC-29: active, assignable people, the requester left out, the suggested one first. */
export function replacementChoices(roster: RosterRow[], detail: Pick<TicketDetail, 'transferRequest'>): RosterRow[] {
  const requesterId = detail.transferRequest?.requester.id ?? null;
  const suggestedId = detail.transferRequest?.suggestedMechanic?.id ?? null;
  return roster
    .filter((row) => row.isActive && row.assignable && row.mechanicId !== requesterId)
    .sort((a, b) => {
      if (a.mechanicId === suggestedId) return -1;
      if (b.mechanicId === suggestedId) return 1;
      if (a.occupied !== b.occupied) return a.occupied ? 1 : -1;
      return a.total - b.total || a.name.localeCompare(b.name);
    });
}

/** AC-29: the pick may be skipped when someone besides the requester stays on the ticket. */
export function pickOptional(detail: Pick<TicketDetail, 'transferRequest' | 'mechanics'>): boolean {
  const requesterId = detail.transferRequest?.requester.id ?? null;
  return detail.mechanics.some((mechanic) => mechanic.id !== requesterId);
}

export function workloadText(row: Pick<RosterRow, 'total' | 'occupied'>): string {
  const jobs = row.total === 0 ? 'No open jobs' : `${row.total} open ${row.total === 1 ? 'job' : 'jobs'}`;
  return `${jobs} · ${row.occupied ? 'On a job' : 'Free now'}`;
}

/** AC-29: what an approval says: "KAB 123 handed to Ana", or "Pedro is off KAB 123" with no pick. */
export function approvedText(plate: string, requesterName: string, replacementName: string | null): string {
  return replacementName ? `${plate} handed to ${replacementName}` : `${firstName(requesterName)} is off ${plate}`;
}

/** AC-29: what a decline says. */
export function declinedText(requesterName: string | null): string {
  return `Kept with ${requesterName ? firstName(requesterName) : 'the mechanic'}. They see your reason.`;
}

export type DecisionOutcome = { kind: 'refresh'; message: string } | { kind: 'show'; message: string };

/** AC-29 and AC-28: what a refused decision says, and whether the screen reloads. */
export function decisionFailure(status: number | null, code: string | null, message: string | null): DecisionOutcome {
  if (status === null) return { kind: 'show', message: 'Decisions need a connection' };
  if (code === 'TRANSFER_DECIDED') return { kind: 'refresh', message: 'Someone already decided this' };
  if (code === 'OWN_TRANSFER') return { kind: 'show', message: 'You can’t decide your own request' };
  if (status === 409) return { kind: 'refresh', message: 'This ticket changed. It has been reloaded.' };
  return { kind: 'show', message: message ?? 'That didn’t go through. Try again.' };
}

/** AC-28: the close errors the server answers that belong under a field. */
export function closeFieldOf(code: string | null): 'closingOdometer' | null {
  return code === 'CLOSING_ODOMETER_BELOW_OPENING' ? 'closingOdometer' : null;
}

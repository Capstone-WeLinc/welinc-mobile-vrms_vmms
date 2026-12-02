import { statusLabel } from '../logic/moves';

// VRMS spec 0035 child 0001: the one rule. The server's state wins; the person's intent replays
// only if it still makes sense. Pure, so every case is unit tested.

export type OutboxKind = 'ticket.status' | 'ticket.step' | 'ticket.photo';
export type OutboxState = 'waiting' | 'sending' | 'not_applied';

export type OutboxRow = {
  id: string;
  system: 'vrms';
  owner_user_id: string;
  kind: OutboxKind;
  target_id: string;
  /** JSON: the request body, without `lastUpdatedAt`. */
  payload: string;
  base_status: string | null;
  file_path: string | null;
  state: OutboxState;
  attempts: number;
  next_try_at: string;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

export type MovePayload = { status: string } & Record<string, unknown>;
export type StepPayload = { issueId: string; stepId: string; checked: boolean };
export type PhotoPayload = { group: 'BEFORE' | 'AFTER'; takenAt: string };

/** AC-9: 5 s, 30 s, 2 min, then every 10 min, by how many tries already failed. */
const STEPS_MS = [5_000, 30_000, 120_000];
const LAST_STEP_MS = 600_000;

export function retryDelayMs(failedTries: number): number {
  return STEPS_MS[failedTries - 1] ?? LAST_STEP_MS;
}

export function nextTryAt(failedTries: number, now: Date): string {
  return new Date(now.getTime() + retryDelayMs(Math.max(1, failedTries))).toISOString();
}

/** AC-6: what to do with a queued move, from the status the person saw and the one now. */
export type MoveDecision =
  | { action: 'send' }
  | { action: 'done' }
  | { action: 'not_applied'; reason: string };

export function moveDecision(baseStatus: string | null, target: string, current: string): MoveDecision {
  if (current === target) return { action: 'done' };
  if (baseStatus === null || current === baseStatus) return { action: 'send' };
  return { action: 'not_applied', reason: notAppliedStatus(current) };
}

export function notAppliedStatus(current: string): string {
  return `Not applied: the ticket is now ${statusLabel(current)}`;
}

export const NO_LONGER_ON_TICKET = "You're no longer on this ticket";
export const LATER_MOVE_REASON = 'Not applied: an earlier change to this ticket was not applied';

/** How a failed send ends (AC-6 to AC-9). */
export type FailureOutcome = { outcome: 'retry'; error: string } | { outcome: 'not_applied'; reason: string };

export function failureOutcome(
  kind: OutboxKind,
  status: number | undefined,
  serverMessage: string | null,
): FailureOutcome {
  // AC-9: no answer, a timeout or a server error waits and tries again
  if (status === undefined || status >= 500 || status === 408 || status === 429) {
    return { outcome: 'retry', error: status === undefined ? 'No connection' : `Server answered ${status}` };
  }
  // A 401 the client's one refresh could not fix: the session is over, the queue waits for it
  if (status === 401) return { outcome: 'retry', error: 'Signed out' };
  if (status === 403) return { outcome: 'not_applied', reason: NO_LONGER_ON_TICKET };
  if (status === 404) return { outcome: 'not_applied', reason: 'Not applied: the ticket is gone' };
  if (kind === 'ticket.step') {
    return { outcome: 'not_applied', reason: serverMessage ?? 'Not applied: the ticket is not In progress any more' };
  }
  return { outcome: 'not_applied', reason: serverMessage ? `Not applied: ${serverMessage}` : 'Not applied' };
}

/** AC-2: a photo already waiting in the queue counts toward a move's photo rule. */
export function waitingPhotosByGroup(rows: Pick<OutboxRow, 'kind' | 'payload' | 'state'>[]): {
  BEFORE: number;
  AFTER: number;
} {
  const counts = { BEFORE: 0, AFTER: 0 };
  for (const row of rows) {
    if (row.kind !== 'ticket.photo' || row.state === 'not_applied') continue;
    const payload = JSON.parse(row.payload) as PhotoPayload;
    counts[payload.group] += 1;
  }
  return counts;
}

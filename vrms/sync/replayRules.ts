import { statusLabel } from '../logic/moves';
import type { TicketDetail, TicketStep } from '../types';

// VRMS spec 0035 child 0001: the one rule. The server's state wins; the person's intent replays
// only if it still makes sense. Pure, so every case is unit tested.

export type OutboxKind =
  | 'ticket.status'
  | 'ticket.step'
  | 'ticket.photo'
  // Child 0002, AC-38
  | 'ticket.checklist'
  | 'photo.move'
  | 'photo.remove'
  | 'transfer.request'
  | 'transfer.withdraw'
  | 'knowledge.suggestion'
  // Spec 0044, AC-46
  | 'knowledge.flag'
  | 'knowledge.not_followed'
  // Spec 0039, AC-10
  | 'time.start'
  | 'time.pause'
  // Spec 0049, AC-22
  | 'hold.start'
  | 'hold.resume'
  | 'hold.date';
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

export type MovePayload = {
  status: string;
  clockEntryId?: string;
  clockAt?: string;
  clockSource?: 'PHONE';
} & Record<string, unknown>;
export type StepPayload = { issueId: string; stepId: string; checked: boolean; at?: string };
export type PhotoPayload = { group: 'BEFORE' | 'AFTER'; takenAt: string };
export type TimeStartPayload = {
  entryId: string;
  at: string;
  source: 'PHONE';
  backdated?: boolean;
  tappedAt?: string;
};
export type TimePausePayload = {
  entryId: string;
  at: string;
  source: 'PHONE';
};

// Child 0002, AC-38: the six new kinds. `target_id` is always the ticket, so one ticket's
// changes go in the order they were made (a checklist save after the ticks queued before it).

/** The whole list as edited, with the version the editor opened (AC-22). */
export type ChecklistPayload = {
  issueId: string;
  checklistVersion: number;
  /** `from`: the place in `after` of a step the server had no id for yet. */
  steps: { id?: string; text: string; from?: number }[];
  /** Edited on top of a step edit still waiting on this phone: the steps that one leaves behind. */
  after?: { id?: string; text: string }[];
};
/** `kind` is the server's attachment kind: `VEHICLE_PHOTO` for Before, `PROOF` for After (AC-15). */
export type PhotoMovePayload = { attachmentId: string; kind: 'VEHICLE_PHOTO' | 'PROOF' };
export type PhotoRemovePayload = { attachmentId: string };
export type TransferRequestPayload = { reasonId: string; note?: string; suggestedMechanicId?: string };
export type TransferWithdrawPayload = { requestId: string };
export type SuggestionPayload = {
  kind: 'CHANGE' | 'NEW_ENTRY';
  entryId?: string;
  repairIssueId: string;
  body: string;
};

/** Spec 0044 AC-31 and AC-33: the body of `POST /vrms/knowledge/feedback`. */
export type FixReason = 'WRONG_PROBLEM' | 'STEPS_DIDNT_FIT' | 'STEP_MISSING' | 'WRONG_PARTS' | 'TOO_VAGUE' | 'OUT_OF_DATE' | 'UNSAFE' | 'OTHER';
export type FeedbackPayload = {
  entryId: string;
  kind: 'FLAG' | 'NOT_FOLLOWED';
  reason: FixReason;
  note?: string;
  issueId?: string;
};

// Spec 0049, AC-22: the three hold kinds. Each carries the phone's time so the server places the
// hold, the resume and the date change when they happened, not when the phone got signal.

export type HoldPartPayload = { name: string; quantity: number; supplier?: string };
/** `POST /vrms/repairs/:id/holds` without `lastUpdatedAt` (AC-5). */
export type HoldStartPayload = {
  reasonId: string;
  note?: string;
  expectedAt: string;
  parts: HoldPartPayload[];
  clockAt: string;
  /** What the form showed, for the hold card while the row waits; never sent (the server refuses unknown fields). */
  shown?: { reasonName: string; reasonCode: string | null; approver?: boolean };
};
/** `POST /vrms/repairs/:id/holds/current/resume`: the status endpoint's Resume clock fields (AC-10). */
export type HoldResumePayload = { clockEntryId?: string; clockAt: string; clockSource?: 'PHONE' };
/** `PATCH /vrms/repairs/:id/holds/current` (AC-13). */
export type HoldDatePayload = { expectedAt: string; reason: string; clockAt: string };

export const HOLD_KINDS: ReadonlySet<OutboxKind> = new Set<OutboxKind>(['hold.start', 'hold.resume', 'hold.date']);

/**
 * Spec 0049: a queued row read as the status move it makes. A hold start moves to On hold at its
 * `clockAt` (every clock on the ticket stops), a resume moves to In progress and carries the
 * clock start. A date change and every other kind make no move.
 */
export function moveOf(row: Pick<OutboxRow, 'kind' | 'payload'>): MovePayload | null {
  if (row.kind !== 'ticket.status' && row.kind !== 'hold.start' && row.kind !== 'hold.resume') return null;
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(row.payload) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (row.kind === 'ticket.status') return payload as MovePayload;
  if (row.kind === 'hold.start') {
    return { status: 'ON_HOLD', ...(typeof payload.clockAt === 'string' ? { clockAt: payload.clockAt } : {}) };
  }
  const resume = payload as HoldResumePayload;
  return {
    status: 'IN_PROGRESS',
    ...(resume.clockEntryId ? { clockEntryId: resume.clockEntryId } : {}),
    ...(resume.clockAt ? { clockAt: resume.clockAt } : {}),
    ...(resume.clockSource ? { clockSource: resume.clockSource } : {}),
  };
}

export const ALREADY_HELD_REASON = 'Not applied: someone else put it on hold first';

const sameTime = (a: string | null | undefined, b: string | null | undefined) =>
  Boolean(a && b) && Date.parse(a!) === Date.parse(b!);

/**
 * Spec 0049, AC-22: a queued hold action sends only while the ticket is where the person left it.
 * The answer to a send that was lost on the way counts as done: the hold with this expected date
 * is there, the ticket is back In progress, or the date already reads the new one.
 */
export function holdDecision(
  kind: 'hold.start' | 'hold.resume' | 'hold.date',
  payload: { expectedAt?: string },
  current: Pick<TicketDetail, 'status' | 'hold'>,
): MoveDecision {
  if (kind === 'hold.start') {
    if (current.status === 'IN_PROGRESS') return { action: 'send' };
    if (current.status === 'ON_HOLD') {
      return sameTime(current.hold?.expectedAt, payload.expectedAt) ? { action: 'done' } : { action: 'not_applied', reason: ALREADY_HELD_REASON };
    }
    return { action: 'not_applied', reason: notAppliedStatus(current.status) };
  }
  if (kind === 'hold.resume') {
    if (current.status === 'ON_HOLD') return { action: 'send' };
    if (current.status === 'IN_PROGRESS') return { action: 'done' };
    return { action: 'not_applied', reason: notAppliedStatus(current.status) };
  }
  if (current.status !== 'ON_HOLD') return { action: 'not_applied', reason: notAppliedStatus(current.status) };
  return sameTime(current.hold?.expectedAt, payload.expectedAt) ? { action: 'done' } : { action: 'send' };
}

export const STALE_STEPS_REASON = 'Someone changed these steps';

/** AC-38: a server code that means the world moved on, in the phone's words. */
const CODE_REASONS: Record<string, string> = {
  STALE_CHECKLIST: STALE_STEPS_REASON,
  TRANSFER_DECIDED: 'The chief already decided',
  TICKET_FINISHED: 'This ticket is finished',
  // Spec 0049
  HOLD_OPEN: 'Not applied: this ticket is already on hold',
  NO_OPEN_HOLD: 'Not applied: this ticket is no longer on hold',
  NO_MECHANIC: 'Not applied: assign a mechanic first',
};
/** Codes whose own server message is the clearest reason. */
const MESSAGE_CODES = new Set(['BEFORE_PHOTO_PROTECTED', 'NOT_YOUR_FILE', 'TRANSFER_PENDING', 'TRANSFER_NOT_ALLOWED']);

const NEW_KINDS = new Set<OutboxKind>([
  'ticket.checklist',
  'photo.move',
  'photo.remove',
  'transfer.request',
  'transfer.withdraw',
  'knowledge.suggestion',
  'knowledge.flag',
  'knowledge.not_followed',
  'hold.start',
  'hold.resume',
  'hold.date',
]);

/** The server trims a step and joins its spaces. */
export const cleanStep = (text: string) => text.trim().replace(/\s+/g, ' ');

const inOrder = (steps: TicketStep[]) => [...steps].sort((a, b) => a.position - b.position);

function holds(steps: TicketStep[], expected: { id?: string; text: string }[]): boolean {
  const now = inOrder(steps);
  return now.length === expected.length && expected.every((step, index) => (!step.id || step.id === now[index]!.id) && cleanStep(step.text) === cleanStep(now[index]!.text));
}

export type ChecklistDecision =
  | { action: 'send'; body: ChecklistPayload }
  | { action: 'done' }
  | { action: 'not_applied'; reason: string };

/**
 * AC-22 and AC-38: a queued checklist save sends only on the steps it was edited from. The person's
 * own earlier edit moves the version too, so an edit made on top of it sends when the server holds
 * exactly what that one left behind; anything else means someone changed the steps.
 */
export function checklistDecision(
  payload: ChecklistPayload,
  issue: { checklistVersion?: number; steps: TicketStep[] } | undefined,
): ChecklistDecision {
  if (!issue) return { action: 'not_applied', reason: STALE_STEPS_REASON };
  const body = (ids: TicketStep[] | null, checklistVersion: number): ChecklistPayload => ({
    issueId: payload.issueId,
    checklistVersion,
    steps: payload.steps.map(({ id, from, text }) => {
      const stepId = id ?? (ids && from !== undefined ? ids[from]?.id : undefined);
      return { ...(stepId ? { id: stepId } : {}), text };
    }),
  });
  if (payload.after && holds(issue.steps, payload.after)) {
    return { action: 'send', body: body(inOrder(issue.steps), issue.checklistVersion ?? payload.checklistVersion) };
  }
  if (issue.checklistVersion === payload.checklistVersion) return { action: 'send', body: body(null, payload.checklistVersion) };
  // Already there: the server took it and its answer was lost on the way
  if (holds(issue.steps, payload.steps)) return { action: 'done' };
  return { action: 'not_applied', reason: STALE_STEPS_REASON };
}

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
export const LATER_TIME_REASON = 'Not applied: the clock start was not applied';

const TIME_CODE_FALLBACKS: Record<string, string> = {
  TICKET_NOT_IN_PROGRESS: 'This ticket is no longer In progress',
  NOTHING_LEFT: 'You already had time logged then',
  ENTRY_ID_TAKEN: 'This time entry was already used',
  BACKDATE_TOO_FAR: 'That start time is too far back',
  ENTRY_NOT_FOUND: 'That clock entry was not found',
};

/** How a failed send ends (AC-6 to AC-9). */
export type FailureOutcome =
  | { outcome: 'retry'; error: string }
  | { outcome: 'not_applied'; reason: string }
  | { outcome: 'done' };

export function failureOutcome(
  kind: OutboxKind,
  status: number | undefined,
  serverMessage: string | null,
  code: string | null = null,
): FailureOutcome {
  // AC-9: no answer, a timeout or a server error waits and tries again
  if (status === undefined || status >= 500 || status === 408 || status === 429) {
    return { outcome: 'retry', error: status === undefined ? 'No connection' : `Server answered ${status}` };
  }
  // A 401 the client's one refresh could not fix: the session is over, the queue waits for it
  if (status === 401) return { outcome: 'retry', error: 'Signed out' };
  if (kind === 'time.start' || kind === 'time.pause') return timeKindFailure(status, serverMessage, code);
  if (NEW_KINDS.has(kind)) return newKindFailure(kind, status, serverMessage, code);
  if (status === 403) return { outcome: 'not_applied', reason: NO_LONGER_ON_TICKET };
  if (status === 404) return { outcome: 'not_applied', reason: 'Not applied: the ticket is gone' };
  if (kind === 'ticket.step') {
    return { outcome: 'not_applied', reason: serverMessage ?? 'Not applied: the ticket is not In progress any more' };
  }
  return { outcome: 'not_applied', reason: serverMessage ? `Not applied: ${serverMessage}` : 'Not applied' };
}

/** Child 0002, AC-38: any other 4xx on the new kinds ends Not applied with the clearest reason. */
function newKindFailure(kind: OutboxKind, status: number, serverMessage: string | null, code: string | null): FailureOutcome {
  // A photo already removed is what the person wanted
  if (kind === 'photo.remove' && status === 404) return { outcome: 'done' };
  if (code && CODE_REASONS[code]) return { outcome: 'not_applied', reason: CODE_REASONS[code] };
  if (code && MESSAGE_CODES.has(code) && serverMessage) return { outcome: 'not_applied', reason: serverMessage };
  if (status === 403 && kind !== 'knowledge.suggestion' && kind !== 'knowledge.flag') return { outcome: 'not_applied', reason: NO_LONGER_ON_TICKET };
  return { outcome: 'not_applied', reason: serverMessage ?? 'Not applied' };
}

/** Spec 0039, Part 1.8: 403 NOT_ASSIGNED reads "You're no longer on this ticket"; 409/400/404 use server message. */
function timeKindFailure(status: number, serverMessage: string | null, code: string | null): FailureOutcome {
  if (status === 403 || code === 'NOT_ASSIGNED') return { outcome: 'not_applied', reason: NO_LONGER_ON_TICKET };
  if (serverMessage) return { outcome: 'not_applied', reason: serverMessage };
  if (code && TIME_CODE_FALLBACKS[code]) return { outcome: 'not_applied', reason: TIME_CODE_FALLBACKS[code] };
  return { outcome: 'not_applied', reason: 'Not applied' };
}

/**
 * AC-38, dependencies inside one ticket: a move or remove of a photo that is still queued (no
 * server id yet) edits that queued row's group or deletes the row instead of queuing a new row.
 */
export type PhotoChangePlan =
  | { action: 'queue' }
  | { action: 'edit_queued'; rowId: string; group: 'BEFORE' | 'AFTER' }
  | { action: 'delete_queued'; rowId: string };

export function photoChangePlan(
  target: { attachmentId: string } | { queuedRowId: string },
  change: { remove: true } | { group: 'BEFORE' | 'AFTER' },
): PhotoChangePlan {
  if ('attachmentId' in target) return { action: 'queue' };
  if ('remove' in change) return { action: 'delete_queued', rowId: target.queuedRowId };
  return { action: 'edit_queued', rowId: target.queuedRowId, group: change.group };
}

/** AC-15: the server's attachment kind for a photo group. */
export function attachmentKindFor(group: 'BEFORE' | 'AFTER'): PhotoMovePayload['kind'] {
  return group === 'BEFORE' ? 'VEHICLE_PHOTO' : 'PROOF';
}

/** AC-21 and AC-38: a queued row can be cancelled (deleted) until it starts sending. */
export function canCancel(row: Pick<OutboxRow, 'state'>): boolean {
  return row.state !== 'sending';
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

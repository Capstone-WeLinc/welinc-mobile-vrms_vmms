import { withStep } from '../logic/resolutions';
import type { HoldDetail, TicketDetail, TicketMove, TicketView } from '../types';
import {
  moveOf,
  waitingPhotosByGroup,
  type HoldDatePayload,
  type HoldStartPayload,
  type OutboxRow,
  type StepPayload,
} from './replayRules';

// VRMS spec 0035 child 0001, AC-2: the cached ticket as the person sees it, with their waiting
// changes on top. The cache keeps the server's copy; the changes live only in `sync_outbox`, so
// a refresh never loses them and a sent change simply stops being drawn on top.

type Waiting = Pick<OutboxRow, 'kind' | 'payload' | 'state' | 'created_at'>;

function pending(rows: Waiting[]): Waiting[] {
  return rows
    .filter((row) => row.state !== 'not_applied')
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export function applyWaiting<T extends TicketView | TicketDetail>(ticket: T, rows: Waiting[]): T {
  let shown: T = ticket;
  for (const row of pending(rows)) {
    const payload = moveOf(row);
    if (payload) {
      const { status } = payload;
      const started =
        status === 'IN_PROGRESS' && 'workStartedAt' in shown && !shown.workStartedAt
          ? { workStartedAt: typeof payload.clockAt === 'string' ? payload.clockAt : row.created_at }
          : {};
      shown = { ...shown, status, ...started, ...heldBy(row) };
    } else if (row.kind === 'hold.date') {
      // Spec 0049, AC-22: the new back date shows at once
      const { expectedAt } = JSON.parse(row.payload) as HoldDatePayload;
      if (shown.hold) shown = { ...shown, hold: { ...shown.hold, expectedAt, late: false } };
    } else if (row.kind === 'ticket.step') {
      const step = JSON.parse(row.payload) as StepPayload;
      shown = withStep(shown, step.issueId, step.stepId, step.checked ? (step.at ?? row.created_at) : null);
    }
  }
  return shown;
}

/**
 * Spec 0049, AC-22: a hold queued on this phone shows its card at once, from what the form saw
 * (`shown`, never sent). A resume clears it.
 */
function heldBy(row: Waiting): Partial<TicketView> {
  if (row.kind === 'hold.resume') return { hold: null };
  if (row.kind !== 'hold.start') return {};
  const payload = JSON.parse(row.payload) as HoldStartPayload;
  const at = payload.clockAt ?? row.created_at;
  const hold: HoldDetail = {
    id: `queued:${at}`,
    reasonCode: payload.shown?.reasonCode ?? null,
    reasonName: payload.shown?.reasonName ?? 'On hold',
    note: payload.note ?? null,
    expectedAt: payload.expectedAt,
    decision: payload.shown?.approver ? 'CONFIRMED' : 'PENDING',
    requestedByName: '',
    startedAt: at,
    late: false,
    parts: payload.parts.map((part, index) => ({ id: `queued:${index}`, name: part.name, quantity: part.quantity, supplier: part.supplier ?? null })),
    canConfirm: false,
    canResume: true,
    canChangeDate: true,
  };
  return { hold };
}

/** A waiting move: the next move waits until it is sent, since the moves come from the server. */
export function waitingMove(rows: Waiting[]): string | null {
  const moves = pending(rows)
    .map((row) => moveOf(row))
    .filter((move) => move !== null);
  return moves[moves.length - 1]?.status ?? null;
}

/** AC-2: photos waiting in the queue, and those already stored, count toward a move's photo rule. */
export function effectiveBlock(
  move: Pick<TicketMove, 'blockedBy'>,
  rows: Waiting[],
  /** The server's photos as last read (kept on the phone): offline, the cached moves may be older. */
  stored: { BEFORE: number; AFTER: number } = { BEFORE: 0, AFTER: 0 },
): string | null {
  const photos = waitingPhotosByGroup(pending(rows));
  if (move.blockedBy === 'beforePhoto' && photos.BEFORE + stored.BEFORE > 0) return null;
  if (move.blockedBy === 'afterPhoto' && photos.AFTER + stored.AFTER > 0) return null;
  return move.blockedBy;
}

/** AC-3: "3 waiting to send". */
export function waitingLabel(count: number): string | null {
  if (count <= 0) return null;
  return count === 1 ? '1 waiting to send' : `${count} waiting to send`;
}

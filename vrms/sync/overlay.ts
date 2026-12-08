import { withStep } from '../logic/resolutions';
import type { TicketDetail, TicketMove, TicketView } from '../types';
import {
  waitingPhotosByGroup,
  type MovePayload,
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
    if (row.kind === 'ticket.status') {
      const payload = JSON.parse(row.payload) as MovePayload;
      const { status } = payload;
      const started =
        status === 'IN_PROGRESS' && 'workStartedAt' in shown && !shown.workStartedAt
          ? { workStartedAt: typeof payload.clockAt === 'string' ? payload.clockAt : row.created_at }
          : {};
      shown = { ...shown, status, ...started };
    } else if (row.kind === 'ticket.step') {
      const step = JSON.parse(row.payload) as StepPayload;
      shown = withStep(shown, step.issueId, step.stepId, step.checked ? (step.at ?? row.created_at) : null);
    }
  }
  return shown;
}

/** A waiting move: the next move waits until it is sent, since the moves come from the server. */
export function waitingMove(rows: Waiting[]): string | null {
  const moves = pending(rows).filter((row) => row.kind === 'ticket.status');
  const last = moves[moves.length - 1];
  return last ? (JSON.parse(last.payload) as MovePayload).status : null;
}

/** AC-2: photos waiting in the queue count toward a move's photo rule. */
export function effectiveBlock(move: Pick<TicketMove, 'blockedBy'>, rows: Waiting[]): string | null {
  const photos = waitingPhotosByGroup(pending(rows));
  if (move.blockedBy === 'beforePhoto' && photos.BEFORE > 0) return null;
  if (move.blockedBy === 'afterPhoto' && photos.AFTER > 0) return null;
  return move.blockedBy;
}

/** AC-3: "3 waiting to send". */
export function waitingLabel(count: number): string | null {
  if (count <= 0) return null;
  return count === 1 ? '1 waiting to send' : `${count} waiting to send`;
}

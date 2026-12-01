import { isAxiosError } from 'axios';

import type { TicketDetail } from '../types';
import {
  LATER_MOVE_REASON,
  failureOutcome,
  moveDecision,
  nextTryAt,
  type MovePayload,
  type OutboxRow,
  type PhotoPayload,
  type StepPayload,
} from './replayRules';

// VRMS spec 0035 child 0001, Replay: one pass over the queue. Tickets are independent (AC-5);
// within a ticket, rows go in the order they were made, and a row that must wait stops that
// ticket for this pass. The store and the API are passed in, so the pass is unit tested.

export interface OutboxStore {
  /** Tickets with a `waiting` row whose try time has passed, for this person only. */
  dueTickets(owner: string, now: string): Promise<string[]>;
  /** This ticket's `waiting` rows, oldest first. */
  waitingRows(owner: string, ticketId: string): Promise<OutboxRow[]>;
  markSending(id: string): Promise<void>;
  /** Sent or counted done: the row and its file go, the ticket's count follows. */
  remove(row: OutboxRow): Promise<void>;
  retryLater(id: string, attempts: number, at: string, error: string): Promise<void>;
  notApplied(id: string, reason: string): Promise<void>;
  saveDetail(owner: string, detail: TicketDetail): Promise<void>;
}

export interface ReplayApi {
  readTicket(ticketId: string): Promise<TicketDetail>;
  move(ticketId: string, body: Record<string, unknown>): Promise<TicketDetail>;
  tick(ticketId: string, step: StepPayload): Promise<void>;
  /** Resolves on a stored or duplicate answer. */
  uploadPhoto(ticketId: string, filePath: string, photo: PhotoPayload): Promise<void>;
}

export type PassResult = { sent: number; notApplied: number; waiting: number };

type Failure = { status: number | undefined; message: string | null };

function failureOf(error: unknown): Failure {
  if (isAxiosError(error)) {
    const data = error.response?.data as { message?: unknown } | undefined;
    const message = typeof data?.message === 'string' ? data.message : Array.isArray(data?.message) ? String(data.message[0]) : null;
    return { status: error.response?.status, message };
  }
  const status = (error as { status?: unknown } | null)?.status;
  return { status: typeof status === 'number' ? status : undefined, message: null };
}

export async function replayPass(
  owner: string,
  store: OutboxStore,
  api: ReplayApi,
  now: Date = new Date(),
): Promise<PassResult> {
  const result: PassResult = { sent: 0, notApplied: 0, waiting: 0 };
  for (const ticketId of await store.dueTickets(owner, now.toISOString())) {
    // One ticket's failure never holds back another's (AC-5)
    await replayTicket(owner, ticketId, store, api, now, result);
  }
  return result;
}

async function replayTicket(
  owner: string,
  ticketId: string,
  store: OutboxStore,
  api: ReplayApi,
  now: Date,
  result: PassResult,
): Promise<void> {
  const rows = await store.waitingRows(owner, ticketId);
  let moveFailed = false;
  for (const row of rows) {
    // AC-6: a move after a move that was not applied is not applied either
    if (moveFailed && row.kind === 'ticket.status') {
      await store.notApplied(row.id, LATER_MOVE_REASON);
      result.notApplied += 1;
      continue;
    }
    await store.markSending(row.id);
    try {
      const outcome = await sendRow(owner, row, store, api);
      if (outcome === 'not_applied') {
        result.notApplied += 1;
        if (row.kind === 'ticket.status') moveFailed = true;
        continue;
      }
      await store.remove(row);
      result.sent += 1;
    } catch (error) {
      const failure = failureOf(error);
      const ending = failureOutcome(row.kind, failure.status, failure.message);
      if (ending.outcome === 'retry') {
        const attempts = row.attempts + 1;
        await store.retryLater(row.id, attempts, nextTryAt(attempts, now), ending.error);
        // In order: the rest of this ticket waits for this row (AC-5)
        result.waiting += rows.length - rows.indexOf(row);
        return;
      }
      await store.notApplied(row.id, ending.reason);
      result.notApplied += 1;
      if (row.kind === 'ticket.status') moveFailed = true;
    }
  }
}

/** Sends one row. Answers 'not_applied' when the replay check refused it (already recorded). */
async function sendRow(
  owner: string,
  row: OutboxRow,
  store: OutboxStore,
  api: ReplayApi,
): Promise<'done' | 'not_applied'> {
  if (row.kind === 'ticket.status') {
    const payload = JSON.parse(row.payload) as MovePayload;
    // AC-6: read the ticket just before the send, for its status and fresh updatedAt
    const current = await api.readTicket(row.target_id);
    const decision = moveDecision(row.base_status, payload.status, current.status);
    if (decision.action === 'done') {
      await store.saveDetail(owner, current);
      return 'done';
    }
    if (decision.action === 'not_applied') {
      await store.saveDetail(owner, current);
      await store.notApplied(row.id, decision.reason);
      return 'not_applied';
    }
    const updated = await api.move(row.target_id, { ...payload, lastUpdatedAt: current.updatedAt });
    await store.saveDetail(owner, updated);
    return 'done';
  }
  if (row.kind === 'ticket.step') {
    // AC-7: last write wins
    await api.tick(row.target_id, JSON.parse(row.payload) as StepPayload);
    return 'done';
  }
  // AC-8: the same file and the group and time fixed when it was taken
  if (!row.file_path) {
    await store.notApplied(row.id, 'Not applied: the photo file is missing');
    return 'not_applied';
  }
  await api.uploadPhoto(row.target_id, row.file_path, JSON.parse(row.payload) as PhotoPayload);
  return 'done';
}

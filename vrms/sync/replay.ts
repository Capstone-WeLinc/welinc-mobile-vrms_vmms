import { isAxiosError } from 'axios';

import type { TicketDetail } from '../types';
import {
  LATER_MOVE_REASON,
  checklistDecision,
  failureOutcome,
  moveDecision,
  nextTryAt,
  type MovePayload,
  type OutboxRow,
  type PhotoPayload,
  type StepPayload,
  type ChecklistPayload,
  type PhotoMovePayload,
  type PhotoRemovePayload,
  type SuggestionPayload,
  type TransferRequestPayload,
  type TransferWithdrawPayload,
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
  /** A sent tick goes into the cached ticket before its row goes, so no screen redraws the old step. */
  applyStep(owner: string, ticketId: string, step: StepPayload, checkedAt: string | null): Promise<void>;
}

export interface ReplayApi {
  readTicket(ticketId: string): Promise<TicketDetail>;
  move(ticketId: string, body: Record<string, unknown>): Promise<TicketDetail>;
  /** Answers the stored step (its `checkedAt`), or nothing in tests. */
  tick(ticketId: string, step: StepPayload): Promise<{ checkedAt: string | null } | void>;
  /** Resolves on a stored or duplicate answer. */
  uploadPhoto(ticketId: string, filePath: string, photo: PhotoPayload): Promise<void>;
  // Child 0002, AC-38
  /** `PUT /vrms/repairs/:id/issues/:issueId/steps`; answers the ticket detail. */
  saveChecklist(ticketId: string, body: ChecklistPayload): Promise<TicketDetail>;
  /** `PATCH /vrms/repairs/:id/attachments/:attachmentId`. */
  movePhoto(ticketId: string, body: PhotoMovePayload): Promise<void>;
  /** `DELETE /vrms/repairs/:id/attachments/:attachmentId`. */
  removePhoto(ticketId: string, body: PhotoRemovePayload): Promise<void>;
  /** `POST /vrms/repairs/:id/transfer-requests`. */
  requestTransfer(ticketId: string, body: TransferRequestPayload): Promise<void>;
  /** `POST /vrms/transfer-requests/:id/withdraw`. */
  withdrawTransfer(body: TransferWithdrawPayload): Promise<void>;
  /** `POST /vrms/knowledge/suggestions`. */
  suggest(body: SuggestionPayload): Promise<void>;
}

export type PassResult = { sent: number; notApplied: number; waiting: number };

type Failure = { status: number | undefined; message: string | null; code: string | null };

function failureOf(error: unknown): Failure {
  if (isAxiosError(error)) {
    const data = error.response?.data as { message?: unknown; code?: unknown } | undefined;
    const message = typeof data?.message === 'string' ? data.message : Array.isArray(data?.message) ? String(data.message[0]) : null;
    return { status: error.response?.status, message, code: typeof data?.code === 'string' ? data.code : null };
  }
  const fake = error as { status?: unknown; message?: unknown; code?: unknown } | null;
  return {
    status: typeof fake?.status === 'number' ? fake.status : undefined,
    message: null,
    code: typeof fake?.code === 'string' ? fake.code : null,
  };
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
      const ending = failureOutcome(row.kind, failure.status, failure.message, failure.code);
      if (ending.outcome === 'done') {
        await store.remove(row);
        result.sent += 1;
        continue;
      }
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
  // A photo can unblock the next move, so the cached ticket takes the server's fresh moves. The
  // photo is already stored: a failed read here must not send it again.
  const refresh = async () => {
    const current = await api.readTicket(row.target_id).catch(() => null);
    if (current) await store.saveDetail(owner, current);
  };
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
    // AC-7: last write wins. The cache takes the server's tick before the row is removed: without
    // it the screen redrew the old cached copy with no waiting row, and the tick undid itself.
    const step = JSON.parse(row.payload) as StepPayload;
    const answer = await api.tick(row.target_id, step);
    const checkedAt = answer ? answer.checkedAt : step.checked ? row.created_at : null;
    await store.applyStep(owner, row.target_id, step, checkedAt);
    return 'done';
  }
  if (row.kind === 'ticket.checklist') {
    const payload = JSON.parse(row.payload) as ChecklistPayload;
    // Child 0002, AC-38: checked against a fresh checklistVersion read just before it sends
    const current = await api.readTicket(row.target_id);
    const decision = checklistDecision(
      payload,
      current.issues.find((issue) => issue.id === payload.issueId),
    );
    if (decision.action === 'not_applied') {
      await store.saveDetail(owner, current);
      await store.notApplied(row.id, decision.reason);
      return 'not_applied';
    }
    await store.saveDetail(owner, decision.action === 'done' ? current : await api.saveChecklist(row.target_id, decision.body));
    return 'done';
  }
  if (row.kind === 'photo.move') {
    await api.movePhoto(row.target_id, JSON.parse(row.payload) as PhotoMovePayload);
    await refresh();
    return 'done';
  }
  if (row.kind === 'photo.remove') {
    await api.removePhoto(row.target_id, JSON.parse(row.payload) as PhotoRemovePayload);
    await refresh();
    return 'done';
  }
  if (row.kind === 'transfer.request' || row.kind === 'transfer.withdraw') {
    if (row.kind === 'transfer.request') {
      await api.requestTransfer(row.target_id, JSON.parse(row.payload) as TransferRequestPayload);
    } else {
      await api.withdrawTransfer(JSON.parse(row.payload) as TransferWithdrawPayload);
    }
    // The ticket's Transfer asked card reads the detail's transferRequest (AC-21)
    await store.saveDetail(owner, await api.readTicket(row.target_id));
    return 'done';
  }
  if (row.kind === 'knowledge.suggestion') {
    await api.suggest(JSON.parse(row.payload) as SuggestionPayload);
    return 'done';
  }
  // AC-8: the same file and the group and time fixed when it was taken
  if (!row.file_path) {
    await store.notApplied(row.id, 'Not applied: the photo file is missing');
    return 'not_applied';
  }
  await api.uploadPhoto(row.target_id, row.file_path, JSON.parse(row.payload) as PhotoPayload);
  await refresh();
  return 'done';
}

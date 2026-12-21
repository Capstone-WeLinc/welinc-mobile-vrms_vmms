import { isAxiosError } from 'axios';

import { formatTrimmedNote } from '../logic/timeLog';
import type { TicketDetail, TimePauseResponse, TimeStartResponse, TimeSwitched } from '../types';
import {
  LATER_MOVE_REASON,
  LATER_TIME_REASON,
  checklistDecision,
  failureOutcome,
  holdDecision,
  moveDecision,
  moveOf,
  HOLD_KINDS,
  nextTryAt,
  type MovePayload,
  type OutboxRow,
  type PhotoPayload,
  type StepPayload,
  type ChecklistPayload,
  type FeedbackPayload,
  type HoldDatePayload,
  type HoldResumePayload,
  type HoldStartPayload,
  type PhotoMovePayload,
  type PhotoRemovePayload,
  type SuggestionPayload,
  type TimePausePayload,
  type TimeStartPayload,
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
  /**
   * Marks the row as sending and answers it as it is now, since the person can change or cancel a
   * waiting row after the pass read it. `null`: it is gone, so nothing is sent.
   */
  markSending(id: string): Promise<OutboxRow | null | void>;
  /** Sent or counted done: the row and its file go, the ticket's count follows. */
  remove(row: OutboxRow): Promise<void>;
  retryLater(id: string, attempts: number, at: string, error: string): Promise<void>;
  notApplied(id: string, reason: string): Promise<void>;
  saveDetail(owner: string, detail: TicketDetail): Promise<void>;
  /** A sent tick goes into the cached ticket before its row goes, so no screen redraws the old step. */
  applyStep(owner: string, ticketId: string, step: StepPayload, checkedAt: string | null): Promise<void>;
  // Spec 0039: optional so pre-existing test fakes keep working without change
  /** AC-5: rewrite waiting time rows' entryId on this ticket when the server answered alreadyRunning. */
  rewriteTimeEntryId?(owner: string, ticketId: string, oldEntryId: string, newEntryId: string): Promise<void>;
  /** AC-12: keep a dismissible note in the ticket's Not applied list when the server trimmed an overlap. */
  recordTrimmedNote?(owner: string, ticketId: string, sourceRowId: string, kind: 'time.start' | 'time.pause', reason: string): Promise<void>;
  /** Part 1.9 fallback: patch cached ticket if the detail read fails after time.start succeeded. */
  applyTimeStart?(owner: string, ticketId: string, answer: TimeStartResponse, payload: TimeStartPayload): Promise<void>;
  /** Part 1.9 fallback: patch cached ticket if the detail read fails after time.pause succeeded. */
  applyTimePause?(owner: string, ticketId: string, answer: TimePauseResponse, payload: TimePausePayload): Promise<void>;
  /**
   * QA (offline Start): a photo was stored but the ticket read after it failed. The cached ticket
   * drops the move rule the photo meets, and the failure is reported.
   */
  photoSent?(owner: string, ticketId: string, group: PhotoPayload['group'], error: unknown): Promise<void>;
  /** Patch a switched-away ticket in cache if refreshing it fails. */
  applyTimeSwitched?(owner: string, switched: TimeSwitched, endedAt: string): Promise<void>;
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
  /** `POST /vrms/knowledge/feedback` (spec 0044, AC-46). */
  feedback?(body: FeedbackPayload): Promise<void>;
  // Spec 0039
  /** `POST /vrms/repairs/:id/time/start`. */
  startTime?(ticketId: string, body: TimeStartPayload): Promise<TimeStartResponse>;
  /** `POST /vrms/repairs/:id/time/pause`. */
  pauseTime?(ticketId: string, body: TimePausePayload): Promise<TimePauseResponse>;
  // Spec 0049, AC-22: each answers the ticket in full
  /** `POST /vrms/repairs/:id/holds`. */
  startHold?(ticketId: string, body: HoldStartPayload & { lastUpdatedAt: string }): Promise<TicketDetail>;
  /** `POST /vrms/repairs/:id/holds/current/resume`. */
  resumeHold?(ticketId: string, body: HoldResumePayload & { lastUpdatedAt: string }): Promise<TicketDetail>;
  /** `PATCH /vrms/repairs/:id/holds/current`. */
  changeHoldDate?(ticketId: string, body: HoldDatePayload & { lastUpdatedAt: string }): Promise<TicketDetail>;
  /** Called when the server paused another truck during a start or status move. */
  onClockSwitched?(switched: TimeSwitched): void;
}

export type PassResult = { sent: number; notApplied: number; waiting: number };

type Failure = { status: number | undefined; message: string | null; code: string | null };

function failureOf(error: unknown): Failure {
  if (isAxiosError(error)) {
    const data = error.response?.data as { message?: unknown; code?: unknown } | undefined;
    const message = typeof data?.message === 'string' ? data.message : Array.isArray(data?.message) ? String(data.message[0]) : null;
    return { status: error.response?.status, message, code: typeof data?.code === 'string' ? data.code : null };
  }
  const fake = error as { status?: unknown; serverMessage?: unknown; message?: unknown; code?: unknown } | null;
  return {
    status: typeof fake?.status === 'number' ? fake.status : undefined,
    message: typeof fake?.serverMessage === 'string' ? fake.serverMessage : null,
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
  const failedEntryIds = new Set<string>();
  for (let index = 0; index < rows.length; index += 1) {
    let row = rows[index]!;
    // AC-6 & spec 0039 AC-13: a move or time row after a move that was not applied is not applied either
    if (moveFailed && (row.kind === 'ticket.status' || row.kind === 'time.start' || row.kind === 'time.pause' || HOLD_KINDS.has(row.kind))) {
      await store.notApplied(row.id, LATER_MOVE_REASON);
      result.notApplied += 1;
      continue;
    }
    // Spec 0039 AC-13: a pause whose start was not applied is not applied either
    if (row.kind === 'time.pause') {
      const pause = JSON.parse(row.payload) as TimePausePayload;
      if (failedEntryIds.has(pause.entryId)) {
        await store.notApplied(row.id, LATER_TIME_REASON);
        result.notApplied += 1;
        continue;
      }
    }
    const current = await store.markSending(row.id);
    if (current === null) continue;
    if (current) {
      row = current;
      rows[index] = current;
    }
    try {
      const outcome = await sendRow(owner, row, rows, index, store, api);
      if (outcome.kind === 'not_applied') {
        result.notApplied += 1;
        if (outcome.blockMoves) moveFailed = true;
        if (outcome.failedEntryId) failedEntryIds.add(outcome.failedEntryId);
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
        result.waiting += rows.length - index;
        return;
      }
      await store.notApplied(row.id, ending.reason);
      result.notApplied += 1;
      const move = moveOf(row);
      if (move) {
        // Spec 0049: a refused hold start or resume is a refused move too
        moveFailed = true;
        if (typeof move.clockEntryId === 'string') failedEntryIds.add(move.clockEntryId);
      } else if (row.kind === 'time.start') {
        // Standalone time.start failure blocks only pauses for its entryId, never later moves/ticks/photos
        const start = JSON.parse(row.payload) as TimeStartPayload;
        failedEntryIds.add(start.entryId);
      }
    }
  }
}

type SendOutcome = { kind: 'done' } | { kind: 'not_applied'; blockMoves?: boolean; failedEntryId?: string };

async function syncSwitched(
  owner: string,
  switched: TimeSwitched,
  endedAt: string,
  store: OutboxStore,
  api: ReplayApi,
): Promise<void> {
  const other = await api.readTicket(switched.ticketId).catch(() => null);
  if (other) await store.saveDetail(owner, other).catch(() => undefined);
  else await store.applyTimeSwitched?.(owner, switched, endedAt).catch(() => undefined);
  api.onClockSwitched?.(switched);
}

async function sendTimeStart(
  owner: string,
  row: OutboxRow,
  payload: TimeStartPayload,
  rows: OutboxRow[],
  index: number,
  store: OutboxStore,
  api: ReplayApi,
): Promise<void> {
  if (!api.startTime) throw new Error('startTime is not configured');
  const answer = await api.startTime(row.target_id, payload);
  // AC-5: alreadyRunning rewrites this ticket's waiting time rows (both in DB and in this pass's memory)
  if (answer.alreadyRunning && answer.entry && answer.entry.id !== payload.entryId) {
    const newId = answer.entry.id;
    await store.rewriteTimeEntryId?.(owner, row.target_id, payload.entryId, newId);
    for (let j = index + 1; j < rows.length; j += 1) {
      const later = rows[j]!;
      if (later.kind !== 'time.start' && later.kind !== 'time.pause') continue;
      const parsed = JSON.parse(later.payload) as TimeStartPayload | TimePausePayload;
      if (parsed.entryId === payload.entryId) {
        later.payload = JSON.stringify({ ...parsed, entryId: newId });
      }
    }
  }
  // AC-12: trimmed overlap becomes a dismissible note; the row still counts as sent
  if (answer.trimmed && answer.trimmed.length > 0) {
    await store.recordTrimmedNote?.(owner, row.target_id, row.id, 'time.start', formatTrimmedNote(answer.trimmed));
  }
  // Part 1.9: save fresh detail before removing the row; patch cache if the read fails
  const fresh = await api.readTicket(row.target_id).catch(() => null);
  if (fresh) await store.saveDetail(owner, fresh);
  else await store.applyTimeStart?.(owner, row.target_id, answer, payload);
  if (answer.switched) {
    await syncSwitched(owner, answer.switched, answer.entry?.startedAt ?? payload.at, store, api);
  }
}

/**
 * Spec 0039, Part 1.4: the move was already done (started or resumed on the web, or the answer was
 * lost on the way). A move that carried a clock start still starts that clock.
 */
async function alreadyDone(
  owner: string,
  row: OutboxRow,
  payload: MovePayload,
  current: TicketDetail,
  rows: OutboxRow[],
  index: number,
  store: OutboxStore,
  api: ReplayApi,
): Promise<SendOutcome> {
  if (payload.status === 'IN_PROGRESS' && typeof payload.clockEntryId === 'string' && typeof payload.clockAt === 'string') {
    const startPayload: TimeStartPayload = {
      entryId: payload.clockEntryId,
      at: payload.clockAt,
      source: payload.clockSource ?? 'PHONE',
    };
    try {
      await sendTimeStart(owner, row, startPayload, rows, index, store, api);
      return { kind: 'done' };
    } catch (error) {
      const failure = failureOf(error);
      const ending = failureOutcome('time.start', failure.status, failure.message, failure.code);
      if (ending.outcome === 'retry') throw error;
      await store.saveDetail(owner, current);
      if (ending.outcome === 'done') return { kind: 'done' };
      await store.notApplied(row.id, ending.reason);
      return { kind: 'not_applied', failedEntryId: startPayload.entryId };
    }
  }
  await store.saveDetail(owner, current);
  return { kind: 'done' };
}

/**
 * Spec 0049, AC-22: a hold start, resume or date change. Read the ticket just before the send for
 * its status, its open hold and a fresh `updatedAt`, as a status move does.
 */
async function sendHold(
  owner: string,
  row: OutboxRow,
  rows: OutboxRow[],
  index: number,
  store: OutboxStore,
  api: ReplayApi,
): Promise<SendOutcome> {
  const kind = row.kind as 'hold.start' | 'hold.resume' | 'hold.date';
  const payload = JSON.parse(row.payload) as Record<string, unknown>;
  const current = await api.readTicket(row.target_id);
  const decision = holdDecision(kind, payload as { expectedAt?: string }, current);
  const move = moveOf(row);
  if (decision.action === 'done') {
    if (move) return alreadyDone(owner, row, move, current, rows, index, store, api);
    await store.saveDetail(owner, current);
    return { kind: 'done' };
  }
  if (decision.action === 'not_applied') {
    await store.saveDetail(owner, current);
    await store.notApplied(row.id, decision.reason);
    // A refused date change leaves the later moves alone; a refused start or resume stops them
    return { kind: 'not_applied', blockMoves: move !== null, failedEntryId: move?.clockEntryId };
  }
  const { shown: _shown, ...sent } = payload;
  const body = { ...sent, lastUpdatedAt: current.updatedAt };
  let updated: TicketDetail;
  if (kind === 'hold.start') {
    if (!api.startHold) throw new Error('startHold is not configured');
    updated = await api.startHold(row.target_id, body as HoldStartPayload & { lastUpdatedAt: string });
  } else if (kind === 'hold.resume') {
    if (!api.resumeHold) throw new Error('resumeHold is not configured');
    updated = await api.resumeHold(row.target_id, body as HoldResumePayload & { lastUpdatedAt: string });
  } else {
    if (!api.changeHoldDate) throw new Error('changeHoldDate is not configured');
    updated = await api.changeHoldDate(row.target_id, body as HoldDatePayload & { lastUpdatedAt: string });
  }
  await store.saveDetail(owner, updated);
  if (updated.clockSwitched) {
    await syncSwitched(owner, updated.clockSwitched, move?.clockAt ?? updated.updatedAt, store, api);
  }
  return { kind: 'done' };
}

/** Sends one row. Answers `not_applied` when the replay check refused it (already recorded). */
async function sendRow(
  owner: string,
  row: OutboxRow,
  rows: OutboxRow[],
  index: number,
  store: OutboxStore,
  api: ReplayApi,
  retried = false,
): Promise<SendOutcome> {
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
    if (decision.action === 'done') return alreadyDone(owner, row, payload, current, rows, index, store, api);
    if (decision.action === 'not_applied') {
      await store.saveDetail(owner, current);
      await store.notApplied(row.id, decision.reason);
      return {
        kind: 'not_applied',
        blockMoves: true,
        failedEntryId: typeof payload.clockEntryId === 'string' ? payload.clockEntryId : undefined,
      };
    }
    let updated: TicketDetail;
    try {
      updated = await api.move(row.target_id, { ...payload, lastUpdatedAt: current.updatedAt });
    } catch (error) {
      // Someone saved the ticket between the read and this send: decide again on the new copy, once
      if (retried || failureOf(error).status !== 409) throw error;
      if ((await api.readTicket(row.target_id)).updatedAt === current.updatedAt) throw error;
      return sendRow(owner, row, rows, index, store, api, true);
    }
    await store.saveDetail(owner, updated);
    if (updated.clockSwitched) {
      await syncSwitched(owner, updated.clockSwitched, payload.clockAt ?? updated.updatedAt, store, api);
    }
    return { kind: 'done' };
  }
  if (HOLD_KINDS.has(row.kind)) return sendHold(owner, row, rows, index, store, api);
  if (row.kind === 'time.start') {
    const payload = JSON.parse(row.payload) as TimeStartPayload;
    await sendTimeStart(owner, row, payload, rows, index, store, api);
    return { kind: 'done' };
  }
  if (row.kind === 'time.pause') {
    if (!api.pauseTime) throw new Error('pauseTime is not configured');
    const payload = JSON.parse(row.payload) as TimePausePayload;
    const answer = await api.pauseTime(row.target_id, payload);
    if (answer.trimmed && answer.trimmed.length > 0) {
      await store.recordTrimmedNote?.(owner, row.target_id, row.id, 'time.pause', formatTrimmedNote(answer.trimmed));
    }
    const fresh = await api.readTicket(row.target_id).catch(() => null);
    if (fresh) await store.saveDetail(owner, fresh);
    else await store.applyTimePause?.(owner, row.target_id, answer, payload);
    return { kind: 'done' };
  }
  if (row.kind === 'ticket.step') {
    // AC-7: last write wins. The cache takes the server's tick before the row is removed: without
    // it the screen redrew the old cached copy with no waiting row, and the tick undid itself.
    const step = JSON.parse(row.payload) as StepPayload;
    const answer = await api.tick(row.target_id, step);
    const checkedAt = answer ? answer.checkedAt : step.checked ? (step.at ?? row.created_at) : null;
    await store.applyStep(owner, row.target_id, step, checkedAt);
    return { kind: 'done' };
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
      return { kind: 'not_applied' };
    }
    await store.saveDetail(owner, decision.action === 'done' ? current : await api.saveChecklist(row.target_id, decision.body));
    return { kind: 'done' };
  }
  if (row.kind === 'photo.move') {
    await api.movePhoto(row.target_id, JSON.parse(row.payload) as PhotoMovePayload);
    await refresh();
    return { kind: 'done' };
  }
  if (row.kind === 'photo.remove') {
    await api.removePhoto(row.target_id, JSON.parse(row.payload) as PhotoRemovePayload);
    await refresh();
    return { kind: 'done' };
  }
  if (row.kind === 'transfer.request' || row.kind === 'transfer.withdraw') {
    if (row.kind === 'transfer.request') {
      await api.requestTransfer(row.target_id, JSON.parse(row.payload) as TransferRequestPayload);
    } else {
      await api.withdrawTransfer(JSON.parse(row.payload) as TransferWithdrawPayload);
    }
    // The ticket's Transfer asked card reads the detail's transferRequest (AC-21). It is already
    // sent: a failed read here must not send it again and report it as refused
    await refresh();
    return { kind: 'done' };
  }
  if (row.kind === 'knowledge.suggestion') {
    await api.suggest(JSON.parse(row.payload) as SuggestionPayload);
    return { kind: 'done' };
  }
  if (row.kind === 'knowledge.flag' || row.kind === 'knowledge.not_followed') {
    if (!api.feedback) throw new Error('feedback is not configured');
    await api.feedback(JSON.parse(row.payload) as FeedbackPayload);
    return { kind: 'done' };
  }
  // AC-8: the same file and the group and time fixed when it was taken
  if (!row.file_path) {
    await store.notApplied(row.id, 'Not applied: the photo file is missing');
    return { kind: 'not_applied' };
  }
  const photo = JSON.parse(row.payload) as PhotoPayload;
  await api.uploadPhoto(row.target_id, row.file_path, photo);
  // QA (offline Start): the read that carries the fresh moves is tried twice; if both fail, the
  // cached ticket drops the photo rule this photo meets and the failure is reported, never silent
  let failure: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await store.saveDetail(owner, await api.readTicket(row.target_id));
      return { kind: 'done' };
    } catch (error) {
      failure = error;
    }
  }
  await store.photoSent?.(owner, row.target_id, photo.group, failure).catch(() => undefined);
  return { kind: 'done' };
}

import { allWaitingRows, cancelQueued, changeQueuedPhoto, enqueue, enqueueBatch, newId, notAppliedRows, waitingRowsFor } from './repositories/outbox';
import { readCachedTickets, readMeta, writeMeta } from './repositories/ticketCache';
import { rememberNotFollowed, type SaidWhy } from './logic/knownFixes';
import { computeMyClock } from './logic/timeLog';
import { currentServerToday } from './sync/clockStore';
import { markSwitchNotified, outboxChanged, syncNow } from './sync/engine';
import {
  attachmentKindFor,
  type ChecklistPayload,
  type FeedbackPayload,
  type OutboxRow,
  type SuggestionPayload,
  type TimePausePayload,
  type TimeStartPayload,
  type TransferRequestPayload,
} from './sync/replayRules';
import type { TicketDetail } from './types';

// VRMS spec 0035 child 0002, AC-38: one write path. Every mechanic write goes into the outbox
// first, online too, and is sent at once when the phone is online (child 0001). The chief's
// decisions never come through here (AC-30).

async function queue(
  owner: string,
  kind: Parameters<typeof enqueue>[0]['kind'],
  ticketId: string,
  payload: Record<string, unknown>,
  optimistic?: TicketDetail | null,
): Promise<string> {
  const row = await enqueue({ owner, kind, ticketId, payload, optimistic });
  outboxChanged();
  void syncNow(owner).catch(() => undefined);
  return row.id;
}

/** How long Save waits for the server before the change is left to send by itself. */
const SAVE_WAIT_MS = 8_000;

export type SaveResult = { state: 'saved' } | { state: 'waiting' } | { state: 'refused'; row: OutboxRow };

/** AC-22: queues the step edit and, online, waits for the server's answer. */
export async function saveChecklist(owner: string, ticketId: string, payload: ChecklistPayload, online: boolean): Promise<SaveResult> {
  const row = await enqueue({ owner, kind: 'ticket.checklist', ticketId, payload });
  outboxChanged();
  if (!online) return { state: 'waiting' };
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    syncNow(owner).catch(() => undefined),
    new Promise((resolve) => {
      timer = setTimeout(resolve, SAVE_WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
  // Waiting is read first: a row refused in between is then found below, never missed
  const waits = (await waitingRowsFor(owner, ticketId)).some((one) => one.id === row.id);
  if (waits) return { state: 'waiting' };
  const refused = (await notAppliedRows(owner, ticketId)).find((one) => one.id === row.id);
  return refused ? { state: 'refused', row: refused } : { state: 'saved' };
}

/** AC-15 and AC-38: a photo still queued is changed in place; a stored one queues a move. */
export async function queuePhotoMove(
  owner: string,
  ticketId: string,
  target: { attachmentId: string } | { queuedRowId: string },
  group: 'BEFORE' | 'AFTER',
): Promise<boolean> {
  if ('queuedRowId' in target) {
    const changed = await changeQueuedPhoto(target.queuedRowId, { group });
    outboxChanged();
    return changed;
  }
  await queue(owner, 'photo.move', ticketId, { attachmentId: target.attachmentId, kind: attachmentKindFor(group) });
  return true;
}

export async function queuePhotoRemove(
  owner: string,
  ticketId: string,
  target: { attachmentId: string } | { queuedRowId: string },
): Promise<boolean> {
  if ('queuedRowId' in target) {
    const changed = await changeQueuedPhoto(target.queuedRowId, { remove: true });
    outboxChanged();
    return changed;
  }
  await queue(owner, 'photo.remove', ticketId, { attachmentId: target.attachmentId });
  return true;
}

export function queueTransferRequest(owner: string, ticketId: string, payload: TransferRequestPayload) {
  return queue(owner, 'transfer.request', ticketId, payload);
}

export function queueTransferWithdraw(owner: string, ticketId: string, requestId: string) {
  return queue(owner, 'transfer.withdraw', ticketId, { requestId });
}

export function queueSuggestion(owner: string, ticketId: string, payload: SuggestionPayload) {
  return queue(owner, 'knowledge.suggestion', ticketId, payload);
}

/**
 * Spec 0044 AC-46: a Flag. One raised away from a ticket has no ticket to queue behind, so it
 * takes the fix's own lane.
 */
export function queueFlag(owner: string, ticketId: string | undefined, payload: FeedbackPayload) {
  return queue(owner, 'knowledge.flag', ticketId ?? `knowledge:${payload.entryId}`, payload);
}

/** Spec 0044 AC-33: why a linked fix wasn't followed, remembered for the send flow's prefill. */
export async function queueNotFollowed(owner: string, ticketId: string, payload: FeedbackPayload & { issueId: string }) {
  const id = await queue(owner, 'knowledge.not_followed', ticketId, payload);
  const said = await readMeta<SaidWhy>('vrms_not_followed').catch(() => null);
  await writeMeta('vrms_not_followed', rememberNotFollowed(said, payload)).catch(() => undefined);
  return id;
}

/** AC-21: Cancel request on a transfer still waiting to send. */
export async function cancelQueuedRow(rowId: string): Promise<boolean> {
  const cancelled = await cancelQueued(rowId);
  outboxChanged();
  return cancelled;
}

export type ClockStartResult = { entryId: string; switchedPlate: string | null };

/**
 * Spec 0039, Part 1.1 & 1.3: queues a `time.start` for `ticketId` with a fixed entryId and time.
 * If another truck's clock is running, also queues its `time.pause` in one transaction.
 */
export async function queueClockStart(
  owner: string,
  ticketId: string,
  options: { at?: Date; backdated?: boolean; tappedAt?: Date; running?: { entryId: string; ticketId: string; plate: string } | null } = {},
): Promise<ClockStartResult> {
  const tap = options.tappedAt ?? new Date();
  const at = options.at ?? tap;
  const atIso = at.toISOString();
  const entryId = newId();
  const startPayload: TimeStartPayload = {
    entryId,
    at: atIso,
    source: 'PHONE',
    ...(options.backdated ? { backdated: true, tappedAt: tap.toISOString() } : {}),
  };

  let running = options.running;
  if (running === undefined) {
    const [cached, waiting] = await Promise.all([readCachedTickets(owner), allWaitingRows(owner)]);
    const clock = computeMyClock(
      cached.map((c) => c.ticket),
      waiting,
      tap,
      currentServerToday(),
    );
    running = clock.running;
  }

  let switchedPlate: string | null = null;
  if (running && running.ticketId !== ticketId) {
    const pausePayload: TimePausePayload = { entryId: running.entryId, at: atIso, source: 'PHONE' };
    await enqueueBatch(
      [
        { owner, kind: 'time.pause', ticketId: running.ticketId, payload: pausePayload },
        { owner, kind: 'time.start', ticketId, payload: startPayload },
      ],
      tap,
    );
    markSwitchNotified(running.entryId);
    switchedPlate = running.plate || null;
  } else {
    await enqueue({ owner, kind: 'time.start', ticketId, payload: startPayload }, tap);
  }
  outboxChanged();
  void syncNow(owner).catch(() => undefined);
  return { entryId, switchedPlate };
}

/** Spec 0039, Part 1.1: queues a `time.pause` for `entryId` with a fixed tap time. */
export async function queueClockPause(owner: string, ticketId: string, entryId: string, now: Date = new Date()): Promise<void> {
  const payload: TimePausePayload = { entryId, at: now.toISOString(), source: 'PHONE' };
  await enqueue({ owner, kind: 'time.pause', ticketId, payload }, now);
  outboxChanged();
  void syncNow(owner).catch(() => undefined);
}

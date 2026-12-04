import { cancelQueued, changeQueuedPhoto, enqueue, notAppliedRows, waitingRowsFor } from './repositories/outbox';
import { outboxChanged, syncNow } from './sync/engine';
import {
  attachmentKindFor,
  type ChecklistPayload,
  type OutboxRow,
  type SuggestionPayload,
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

/** AC-21: Cancel request on a transfer still waiting to send. */
export async function cancelQueuedRow(rowId: string): Promise<boolean> {
  const cancelled = await cancelQueued(rowId);
  outboxChanged();
  return cancelled;
}

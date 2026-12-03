import { cancelQueued, changeQueuedPhoto, enqueue } from './repositories/outbox';
import { outboxChanged, syncNow } from './sync/engine';
import {
  attachmentKindFor,
  type ChecklistPayload,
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

export function queueChecklist(owner: string, ticketId: string, payload: ChecklistPayload) {
  return queue(owner, 'ticket.checklist', ticketId, payload);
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

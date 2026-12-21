import { Directory, File, Paths } from 'expo-file-system';
import type { SQLiteDatabase } from 'expo-sqlite';

import type { TicketDetail } from '../types';
import type { OutboxStore } from '../sync/replay';
import {
  canCancel,
  photoChangePlan,
  type OutboxKind,
  type OutboxRow,
  type PhotoPayload,
  type TimePausePayload,
  type TimeStartPayload,
} from '../sync/replayRules';
import { withPhotoSent } from '../logic/photos';
import { withStep } from '../logic/resolutions';
import { reportHandled } from '../../services/monitoring';
import { patchTicketTimePause, patchTicketTimeStart, patchTicketTimeSwitched } from '../logic/timeLog';
import { patchCachedTicket, saveDetail, vrmsDb } from './ticketCache';
import { vrmsTransaction } from './transaction';

// VRMS spec 0035 child 0001: the `sync_outbox` table and its photo files. A row is written
// before the screen shows the change and deleted only once the server took it, or the person
// dismissed or removed it. Rows belong to one person; nobody else sends or sees them.

const OUTBOX_DIR = 'vrms-outbox';

function outboxDir(): Directory {
  return new Directory(Paths.document, OUTBOX_DIR);
}

function deleteFile(path: string | null): void {
  if (!path) return;
  try {
    const file = new File(path);
    if (file.exists) file.delete();
  } catch {
    // A file already gone is the same as deleted
  }
}

export function newId(): string {
  const random = globalThis.crypto?.randomUUID?.();
  if (random) return random;
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

async function recount(database: SQLiteDatabase, owner: string, ticketId: string): Promise<void> {
  await database.runAsync(
    `UPDATE vrms_tickets SET pending_count =
      (SELECT COUNT(*) FROM sync_outbox WHERE target_id = ? AND owner_user_id = ? AND state <> 'not_applied')
     WHERE id = ? AND owner_user_id = ?`,
    ticketId,
    owner,
    ticketId,
    owner,
  );
}

export type QueueInput = {
  owner: string;
  kind: OutboxKind;
  ticketId: string;
  payload: Record<string, unknown>;
  baseStatus?: string | null;
  /** A photo: the resized file, copied into the app's documents folder before the row is written. */
  sourceFile?: string | null;
  /** The cached ticket as the screen shows it now, saved in the same transaction (AC-2). */
  optimistic?: TicketDetail | null;
};

/** AC-2: one SQLite transaction writes the row, the shown copy and the waiting count. */
export async function enqueue(input: QueueInput, now: Date = new Date()): Promise<OutboxRow> {
  const database = await vrmsDb();
  const id = newId();
  let filePath: string | null = null;
  if (input.sourceFile) {
    const dir = outboxDir();
    if (!dir.exists) dir.create({ intermediates: true });
    const target = new File(dir, `${id}.jpg`);
    await new File(input.sourceFile).copy(target);
    filePath = target.uri;
  }
  const at = now.toISOString();
  const row: OutboxRow = {
    id,
    system: 'vrms',
    owner_user_id: input.owner,
    kind: input.kind,
    target_id: input.ticketId,
    payload: JSON.stringify(input.payload),
    base_status: input.baseStatus ?? null,
    file_path: filePath,
    state: 'waiting',
    attempts: 0,
    next_try_at: at,
    last_error: null,
    created_at: at,
    updated_at: at,
  };
  try {
    await vrmsTransaction(database, async () => {
      await database.runAsync(
        `INSERT INTO sync_outbox
          (id, system, owner_user_id, kind, target_id, payload, base_status, file_path, state,
           attempts, next_try_at, last_error, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        row.id,
        row.system,
        row.owner_user_id,
        row.kind,
        row.target_id,
        row.payload,
        row.base_status,
        row.file_path,
        row.state,
        row.attempts,
        row.next_try_at,
        row.last_error,
        row.created_at,
        row.updated_at,
      );
      if (input.optimistic) await saveDetail(input.owner, input.optimistic);
      await recount(database, input.owner, input.ticketId);
    });
  } catch (error) {
    deleteFile(filePath);
    throw error;
  }
  return row;
}

/**
 * Spec 0039, Part 1.3: writes multiple outbox rows (e.g. truck A's time.pause and truck B's
 * time.start or status move) in one SQLite transaction, recounting each affected ticket.
 */
export async function enqueueBatch(inputs: QueueInput[], now: Date = new Date()): Promise<OutboxRow[]> {
  if (inputs.length === 0) return [];
  const database = await vrmsDb();
  const at = now.toISOString();
  const rows: OutboxRow[] = inputs.map((input) => ({
    id: newId(),
    system: 'vrms',
    owner_user_id: input.owner,
    kind: input.kind,
    target_id: input.ticketId,
    payload: JSON.stringify(input.payload),
    base_status: input.baseStatus ?? null,
    file_path: null,
    state: 'waiting',
    attempts: 0,
    next_try_at: at,
    last_error: null,
    created_at: at,
    updated_at: at,
  }));
  await vrmsTransaction(database, async () => {
    const tickets = new Map<string, string>();
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i]!;
      const input = inputs[i]!;
      await database.runAsync(
        `INSERT INTO sync_outbox
          (id, system, owner_user_id, kind, target_id, payload, base_status, file_path, state,
           attempts, next_try_at, last_error, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        row.id,
        row.system,
        row.owner_user_id,
        row.kind,
        row.target_id,
        row.payload,
        row.base_status,
        row.file_path,
        row.state,
        row.attempts,
        row.next_try_at,
        row.last_error,
        row.created_at,
        row.updated_at,
      );
      if (input.optimistic) await saveDetail(input.owner, input.optimistic);
      tickets.set(input.ticketId, input.owner);
    }
    for (const [ticketId, owner] of tickets) {
      await recount(database, owner, ticketId);
    }
  });
  return rows;
}

/** The store the replay pass uses (child 0001, Replay). */
export const outboxStore: OutboxStore = {
  async dueTickets(owner, now) {
    const database = await vrmsDb();
    const rows = await database.getAllAsync<{ target_id: string }>(
      `SELECT target_id FROM sync_outbox
        WHERE owner_user_id = ? AND state = 'waiting'
        GROUP BY target_id HAVING MIN(next_try_at) <= ?
        ORDER BY MIN(created_at)`,
      owner,
      now,
    );
    return rows.map((row) => row.target_id);
  },
  async waitingRows(owner, ticketId) {
    const database = await vrmsDb();
    return database.getAllAsync<OutboxRow>(
      `SELECT * FROM sync_outbox WHERE owner_user_id = ? AND target_id = ? AND state = 'waiting'
        ORDER BY created_at, id`,
      owner,
      ticketId,
    );
  },
  async markSending(id) {
    const database = await vrmsDb();
    await database.runAsync(
      "UPDATE sync_outbox SET state = 'sending', updated_at = ? WHERE id = ?",
      new Date().toISOString(),
      id,
    );
    return (await database.getFirstAsync<OutboxRow>('SELECT * FROM sync_outbox WHERE id = ?', id)) ?? null;
  },
  async remove(row) {
    const database = await vrmsDb();
    await vrmsTransaction(database, async () => {
      await database.runAsync('DELETE FROM sync_outbox WHERE id = ?', row.id);
      await recount(database, row.owner_user_id, row.target_id);
    });
    deleteFile(row.file_path);
  },
  async retryLater(id, attempts, at, error) {
    const database = await vrmsDb();
    await database.runAsync(
      "UPDATE sync_outbox SET state = 'waiting', attempts = ?, next_try_at = ?, last_error = ?, updated_at = ? WHERE id = ?",
      attempts,
      at,
      error,
      new Date().toISOString(),
      id,
    );
  },
  async notApplied(id, reason) {
    const database = await vrmsDb();
    await vrmsTransaction(database, async () => {
      await database.runAsync(
        "UPDATE sync_outbox SET state = 'not_applied', last_error = ?, updated_at = ? WHERE id = ?",
        reason,
        new Date().toISOString(),
        id,
      );
      const row = await database.getFirstAsync<Pick<OutboxRow, 'owner_user_id' | 'target_id'>>(
        'SELECT owner_user_id, target_id FROM sync_outbox WHERE id = ?',
        id,
      );
      if (row) await recount(database, row.owner_user_id, row.target_id);
    });
  },
  async applyStep(owner, ticketId, step, checkedAt) {
    await patchCachedTicket(owner, ticketId, (ticket) => withStep(ticket, step.issueId, step.stepId, checkedAt));
  },
  async saveDetail(owner, detail) {
    await saveDetail(owner, detail);
  },
  async rewriteTimeEntryId(owner, ticketId, oldEntryId, newEntryId) {
    const database = await vrmsDb();
    await vrmsTransaction(database, async () => {
      const waiting = await database.getAllAsync<OutboxRow>(
        `SELECT * FROM sync_outbox
          WHERE owner_user_id = ? AND target_id = ? AND kind IN ('time.start', 'time.pause') AND state <> 'not_applied'`,
        owner,
        ticketId,
      );
      const updatedAt = new Date().toISOString();
      for (const row of waiting) {
        const parsed = JSON.parse(row.payload) as TimeStartPayload | TimePausePayload;
        if (parsed.entryId !== oldEntryId) continue;
        await database.runAsync(
          'UPDATE sync_outbox SET payload = ?, updated_at = ? WHERE id = ?',
          JSON.stringify({ ...parsed, entryId: newEntryId }),
          updatedAt,
          row.id,
        );
      }
    });
  },
  async recordTrimmedNote(owner, ticketId, sourceRowId, kind, reason) {
    const database = await vrmsDb();
    const at = new Date().toISOString();
    const id = `trimmed-${sourceRowId}`;
    await database.runAsync(
      `INSERT OR REPLACE INTO sync_outbox
        (id, system, owner_user_id, kind, target_id, payload, base_status, file_path, state,
         attempts, next_try_at, last_error, created_at, updated_at)
        VALUES (?, 'vrms', ?, ?, ?, ?, NULL, NULL, 'not_applied', 0, ?, ?, ?, ?)`,
      id,
      owner,
      kind,
      ticketId,
      JSON.stringify({ trimmed: true }),
      at,
      reason,
      at,
      at,
    );
  },
  async applyTimeStart(owner, ticketId, answer, payload) {
    await patchCachedTicket<TicketDetail>(owner, ticketId, (ticket) => patchTicketTimeStart(ticket, answer, payload));
  },
  async applyTimePause(owner, ticketId, answer, payload) {
    await patchCachedTicket<TicketDetail>(owner, ticketId, (ticket) => patchTicketTimePause(ticket, answer, payload));
  },
  async photoSent(owner, ticketId, group, error) {
    reportHandled(error, 'vrms.photo.refresh');
    await patchCachedTicket<TicketDetail>(owner, ticketId, (ticket) => withPhotoSent(ticket, group));
  },
  async applyTimeSwitched(owner, switched, endedAt) {
    await patchCachedTicket<TicketDetail>(owner, switched.ticketId, (ticket) =>
      patchTicketTimeSwitched(ticket, switched.entryId, endedAt),
    );
  },
};

/** App start: a row left `sending` means the app died mid send; every kind is safe to resend. */
export async function resetSending(): Promise<void> {
  const database = await vrmsDb();
  await database.runAsync("UPDATE sync_outbox SET state = 'waiting' WHERE state = 'sending'");
}

/** AC-9: the network came back, so waiting rows try again now and the retry steps start over. */
export async function retryAllNow(owner: string): Promise<void> {
  const database = await vrmsDb();
  await database.runAsync(
    "UPDATE sync_outbox SET next_try_at = ?, attempts = 0 WHERE owner_user_id = ? AND state = 'waiting'",
    new Date().toISOString(),
    owner,
  );
}

/** AC-9: when the earliest waiting row may try again, or null when nothing waits. */
export async function nextTryTime(owner: string): Promise<string | null> {
  const database = await vrmsDb();
  const row = await database.getFirstAsync<{ at: string | null }>(
    "SELECT MIN(next_try_at) AS at FROM sync_outbox WHERE owner_user_id = ? AND state = 'waiting'",
    owner,
  );
  return row?.at ?? null;
}

/** AC-3: waiting changes in all (the Repairs tab) or for one ticket. */
/** Refused photos still kept on the phone: a sign out deletes them, so it says so too. */
export async function refusedPhotoCount(owner: string): Promise<number> {
  const database = await vrmsDb();
  const row = await database.getFirstAsync<{ n: number }>(
    "SELECT COUNT(*) AS n FROM sync_outbox WHERE owner_user_id = ? AND state = 'not_applied' AND file_path IS NOT NULL",
    owner,
  );
  return row?.n ?? 0;
}

export async function waitingCount(owner: string, ticketId?: string): Promise<number> {
  const database = await vrmsDb();
  const row = ticketId
    ? await database.getFirstAsync<{ n: number }>(
        "SELECT COUNT(*) AS n FROM sync_outbox WHERE owner_user_id = ? AND target_id = ? AND state <> 'not_applied'",
        owner,
        ticketId,
      )
    : await database.getFirstAsync<{ n: number }>(
        "SELECT COUNT(*) AS n FROM sync_outbox WHERE owner_user_id = ? AND state <> 'not_applied'",
        owner,
      );
  return row?.n ?? 0;
}

/** AC-10: the Not applied rows, for one ticket or all of this person's. */
export async function notAppliedRows(owner: string, ticketId?: string): Promise<OutboxRow[]> {
  const database = await vrmsDb();
  return ticketId
    ? database.getAllAsync<OutboxRow>(
        "SELECT * FROM sync_outbox WHERE owner_user_id = ? AND target_id = ? AND state = 'not_applied' ORDER BY created_at",
        owner,
        ticketId,
      )
    : database.getAllAsync<OutboxRow>(
        "SELECT * FROM sync_outbox WHERE owner_user_id = ? AND state = 'not_applied' ORDER BY created_at",
        owner,
      );
}

/** This ticket's waiting rows (photos waiting count toward a move's photo rule, AC-2). */
export async function waitingRowsFor(owner: string, ticketId: string): Promise<OutboxRow[]> {
  const database = await vrmsDb();
  return database.getAllAsync<OutboxRow>(
    "SELECT * FROM sync_outbox WHERE owner_user_id = ? AND target_id = ? AND state <> 'not_applied' ORDER BY created_at",
    owner,
    ticketId,
  );
}

/** Spec 0039: every waiting row of this person across all tickets (for computing clock state). */
export async function allWaitingRows(owner: string): Promise<OutboxRow[]> {
  const database = await vrmsDb();
  return database.getAllAsync<OutboxRow>(
    "SELECT * FROM sync_outbox WHERE owner_user_id = ? AND state <> 'not_applied' ORDER BY created_at, id",
    owner,
  );
}

/** AC-10: Dismiss (or Remove for a photo): the row and its file go. */
export async function dismiss(row: OutboxRow): Promise<void> {
  await outboxStore.remove(row);
}

/** AC-10: Retry a Not applied photo: it waits again, with the same file. */
export async function retryNotApplied(id: string): Promise<void> {
  const database = await vrmsDb();
  await vrmsTransaction(database, async () => {
    await database.runAsync(
      "UPDATE sync_outbox SET state = 'waiting', attempts = 0, next_try_at = ?, last_error = NULL WHERE id = ?",
      new Date().toISOString(),
      id,
    );
    const row = await database.getFirstAsync<Pick<OutboxRow, 'owner_user_id' | 'target_id'>>(
      'SELECT owner_user_id, target_id FROM sync_outbox WHERE id = ?',
      id,
    );
    if (row) await recount(database, row.owner_user_id, row.target_id);
  });
}

/**
 * AC-11: sign in by someone else, or a sign out the person confirmed: the rows and files go.
 * With `keepOwner`, only other people's rows go (the same person signing in again keeps theirs).
 */
export async function clearOutbox(keepOwner?: string): Promise<void> {
  const database = await vrmsDb();
  const rows = keepOwner
    ? await database.getAllAsync<Pick<OutboxRow, 'file_path'>>(
        'SELECT file_path FROM sync_outbox WHERE owner_user_id <> ?',
        keepOwner,
      )
    : await database.getAllAsync<Pick<OutboxRow, 'file_path'>>('SELECT file_path FROM sync_outbox');
  if (keepOwner) await database.runAsync('DELETE FROM sync_outbox WHERE owner_user_id <> ?', keepOwner);
  else await database.runAsync('DELETE FROM sync_outbox');
  for (const row of rows) deleteFile(row.file_path);
}

/**
 * Child 0002, AC-38: a move or remove of a photo still in the queue changes that queued row
 * (its group, or the row and its file go) instead of queuing a new change. Answers false when
 * the photo is sending right now, so the screen can say to try again in a moment.
 */
export async function changeQueuedPhoto(
  rowId: string,
  change: { remove: true } | { group: 'BEFORE' | 'AFTER' },
): Promise<boolean> {
  const database = await vrmsDb();
  const row = await database.getFirstAsync<OutboxRow>('SELECT * FROM sync_outbox WHERE id = ?', rowId);
  if (!row) return true;
  if (!canCancel(row)) return false;
  const plan = photoChangePlan({ queuedRowId: rowId }, change);
  if (plan.action === 'delete_queued') {
    await outboxStore.remove(row);
    return true;
  }
  if (plan.action === 'edit_queued') {
    const payload = JSON.parse(row.payload) as PhotoPayload;
    await database.runAsync(
      'UPDATE sync_outbox SET payload = ?, updated_at = ? WHERE id = ?',
      JSON.stringify({ ...payload, group: plan.group }),
      new Date().toISOString(),
      rowId,
    );
  }
  return true;
}

/** AC-21: Cancel request on a queued transfer (any queued row) before it starts sending. */
export async function cancelQueued(rowId: string): Promise<boolean> {
  const database = await vrmsDb();
  const row = await database.getFirstAsync<OutboxRow>('SELECT * FROM sync_outbox WHERE id = ?', rowId);
  if (!row) return true;
  if (!canCancel(row)) return false;
  await outboxStore.remove(row);
  return true;
}

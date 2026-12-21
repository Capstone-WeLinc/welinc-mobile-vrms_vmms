import type { SQLiteDatabase } from 'expo-sqlite';

import { getDatabase } from '../../database/database';
import { ticketsChanged, vrmsDataCleared } from '../events';
import {
  LIST_FLAG,
  PAGE_SIZE,
  VRMS_SCHEMA_VERSION,
  canDropTicket,
  linkedEntryIds,
  mergeDetail,
  mergeListItem,
  sortKeyFor,
  type CachedTicketRow,
  type ListFlag,
  type TicketList,
} from '../logic/cacheRules';
import type {
  KnowledgeEntryDetail,
  TicketDetail,
  TicketView,
  TransferQueue,
  TransferQueueItem,
} from '../types';
import { vrmsTransaction } from './transaction';
import { allWaitingRows } from './outbox';
import { applyWaiting } from '../sync/overlay';

export type { TicketList } from '../logic/cacheRules';

// VRMS spec 0035, cross child contract: VRMS's tables live in VMMS's `vmms_mobile.db`, created
// here with CREATE TABLE IF NOT EXISTS and versioned by the `vrms_schema_version` row in
// `sync_metadata`, never by VMMS's PRAGMA user_version. Each upgrade step is idempotent, so a
// version 1 or 2 database upgrades in place and its outbox rows stay.

const LIST_FETCHED: Record<TicketList, string> = {
  mine: 'vrms_mine_fetched_at',
  history: 'vrms_history_fetched_at',
  signoff: 'vrms_signoff_fetched_at',
  done: 'vrms_done_fetched_at',
};

/** Child 0002's `sync_metadata` rows (VRMS keys only). All of them belong to one person. */
export type VrmsMetaKey =
  | 'vrms_permissions'
  | 'vrms_last_worked_ticket'
  | 'vrms_suggestions_local'
  | 'vrms_inbox_page'
  | 'vrms_transfers_meta'
  | 'vrms_recent_people'
  | 'vrms_transfer_options'
  | 'vrms_hold_reasons'
  | 'vrms_team'
  | 'vrms_garage_pick'
  | 'vrms_checked_by_you'
  | 'vrms_not_followed'
  | `vrms_send_draft_${string}`
  | `vrms_review_marks_${string}`
  | `vrms_photos_${string}`;
const META_OWNER = 'vrms_meta_owner';
const SCHEMA_KEY = 'vrms_schema_version';

let ready: Promise<SQLiteDatabase> | null = null;

async function addColumnIfMissing(database: SQLiteDatabase, table: string, column: string, definition: string) {
  const columns = await database.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`);
  if (!columns.some((existing) => existing.name === column)) {
    await database.execAsync(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export async function ensureVrmsTables(db?: SQLiteDatabase): Promise<SQLiteDatabase> {
  const database = db ?? (await getDatabase());
  // Per connection: a write while Maintenance's sync holds the lock waits up to 5 s, not fails
  await database.execAsync('PRAGMA busy_timeout = 5000');
  await database.execAsync(`
    CREATE TABLE IF NOT EXISTS vrms_tickets (
      id TEXT PRIMARY KEY NOT NULL,
      owner_user_id TEXT NOT NULL,
      json TEXT NOT NULL,
      has_detail INTEGER NOT NULL DEFAULT 0,
      in_mine INTEGER NOT NULL DEFAULT 0,
      in_history INTEGER NOT NULL DEFAULT 0,
      sort_key INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      fetched_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_vrms_tickets_owner_mine ON vrms_tickets(owner_user_id, in_mine, sort_key);
    CREATE TABLE IF NOT EXISTS sync_outbox (
      id TEXT PRIMARY KEY NOT NULL,
      system TEXT NOT NULL,
      owner_user_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      target_id TEXT NOT NULL,
      payload TEXT NOT NULL,
      base_status TEXT,
      file_path TEXT,
      state TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      next_try_at TEXT NOT NULL,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sync_outbox_owner_state ON sync_outbox(owner_user_id, state, target_id, created_at);
    CREATE TABLE IF NOT EXISTS vrms_transfer_requests (
      id TEXT PRIMARY KEY NOT NULL,
      owner_user_id TEXT NOT NULL,
      json TEXT NOT NULL,
      fetched_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS vrms_knowledge_entries (
      id TEXT PRIMARY KEY NOT NULL,
      owner_user_id TEXT NOT NULL,
      json TEXT NOT NULL,
      fetched_at TEXT NOT NULL
    );
  `);
  // Version 2 (child 0001): the waiting count on each cached ticket
  await addColumnIfMissing(database, 'vrms_tickets', 'pending_count', 'INTEGER NOT NULL DEFAULT 0');
  // Version 3 (child 0002, AC-39): the chief's To check list and the Done tab
  await addColumnIfMissing(database, 'vrms_tickets', 'in_signoff', 'INTEGER NOT NULL DEFAULT 0');
  await addColumnIfMissing(database, 'vrms_tickets', 'in_done', 'INTEGER NOT NULL DEFAULT 0');
  await database.runAsync(
    'INSERT OR REPLACE INTO sync_metadata (key, value) VALUES (?, ?)',
    SCHEMA_KEY,
    String(VRMS_SCHEMA_VERSION),
  );
  return database;
}

/** The app database with VRMS's tables ready (shared with the outbox repository). */
export async function vrmsDb(): Promise<SQLiteDatabase> {
  if (!ready) ready = ensureVrmsTables().catch((error: unknown) => {
    ready = null;
    throw error;
  });
  return ready;
}

async function writeRow(database: SQLiteDatabase, row: CachedTicketRow): Promise<void> {
  await database.runAsync(
    `INSERT OR REPLACE INTO vrms_tickets
      (id, owner_user_id, json, has_detail, in_mine, in_history, in_signoff, in_done, sort_key, updated_at, fetched_at, pending_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
        (SELECT COUNT(*) FROM sync_outbox WHERE target_id = ? AND owner_user_id = ? AND state <> 'not_applied'))`,
    row.id,
    row.owner_user_id,
    row.json,
    row.has_detail,
    row.in_mine,
    row.in_history,
    row.in_signoff ?? 0,
    row.in_done ?? 0,
    row.sort_key,
    row.updated_at,
    row.fetched_at,
    row.id,
    row.owner_user_id,
  );
}

async function readRow(database: SQLiteDatabase, id: string): Promise<CachedTicketRow | null> {
  return database.getFirstAsync<CachedTicketRow>('SELECT * FROM vrms_tickets WHERE id = ?', id);
}

/** Rows and VRMS keys another person left on this phone go at sign in (child 0001 AC-11). */
export async function pruneOtherOwners(ownerUserId: string): Promise<void> {
  const database = await vrmsDb();
  await vrmsTransaction(database, async () => {
    await database.runAsync('DELETE FROM vrms_tickets WHERE owner_user_id <> ?', ownerUserId);
    await database.runAsync('DELETE FROM vrms_transfer_requests WHERE owner_user_id <> ?', ownerUserId);
    await database.runAsync('DELETE FROM vrms_knowledge_entries WHERE owner_user_id <> ?', ownerUserId);
    const owner = await database.getFirstAsync<{ value: string }>(
      'SELECT value FROM sync_metadata WHERE key = ?',
      META_OWNER,
    );
    if (owner?.value !== ownerUserId) {
      await deletePersonKeys(database);
      await database.runAsync('INSERT OR REPLACE INTO sync_metadata (key, value) VALUES (?, ?)', META_OWNER, ownerUserId);
    }
  });
}

async function deletePersonKeys(database: SQLiteDatabase): Promise<void> {
  await database.runAsync(
    "DELETE FROM sync_metadata WHERE key LIKE 'vrms\\_%' ESCAPE '\\' AND key <> ?",
    SCHEMA_KEY,
  );
}

/**
 * AC-39: after a refresh, a cached ticket that no list holds and no queued change targets goes,
 * and so does every known fix no remaining ticket links.
 */
async function sweep(database: SQLiteDatabase, ownerUserId: string): Promise<void> {
  const rows = await database.getAllAsync<Pick<CachedTicketRow, 'id' | ListFlag> & { queued: number }>(
    `SELECT t.id, t.in_mine, t.in_history, t.in_signoff, t.in_done,
       (SELECT COUNT(*) FROM sync_outbox o WHERE o.target_id = t.id AND o.owner_user_id = t.owner_user_id) AS queued
     FROM vrms_tickets t WHERE t.owner_user_id = ?`,
    ownerUserId,
  );
  for (const row of rows) {
    if (canDropTicket(row, row.queued)) await database.runAsync('DELETE FROM vrms_tickets WHERE id = ?', row.id);
  }
  const kept = await database.getAllAsync<{ json: string }>(
    'SELECT json FROM vrms_tickets WHERE owner_user_id = ?',
    ownerUserId,
  );
  const linked = linkedEntryIds(kept.map((row) => JSON.parse(row.json) as TicketView));
  const entries = await database.getAllAsync<{ id: string }>(
    'SELECT id FROM vrms_knowledge_entries WHERE owner_user_id = ?',
    ownerUserId,
  );
  for (const entry of entries) {
    if (!linked.has(entry.id)) await database.runAsync('DELETE FROM vrms_knowledge_entries WHERE id = ?', entry.id);
  }
}

/** Write one page of a list. Page 1 replaces that list's flags in the same transaction. */
export async function saveListPage(
  ownerUserId: string,
  list: TicketList,
  page: number,
  items: TicketView[],
  fetchedAt: string = new Date().toISOString(),
): Promise<void> {
  const database = await vrmsDb();
  await vrmsTransaction(database, async () => {
    if (page === 1) {
      await database.runAsync(
        `UPDATE vrms_tickets SET ${LIST_FLAG[list]} = 0 WHERE owner_user_id = ?`,
        ownerUserId,
      );
    }
    for (const [index, item] of items.entries()) {
      const existing = await readRow(database, item.id);
      await writeRow(
        database,
        mergeListItem(existing, item, {
          ownerUserId,
          list,
          sortKey: sortKeyFor(page, index),
          fetchedAt,
        }),
      );
    }
    if (page === 1) await sweep(database, ownerUserId);
    await database.runAsync(
      'INSERT OR REPLACE INTO sync_metadata (key, value) VALUES (?, ?)',
      LIST_FETCHED[list],
      fetchedAt,
    );
  });
  ticketsChanged();
}

/**
 * A move or hold still waiting to send, drawn on the cached copy, so a list puts the ticket in the
 * section the person just moved it to (AC-2). Ticked steps only show on the ticket itself.
 */
async function waitingMoves(ownerUserId: string): Promise<<T extends TicketView | TicketDetail>(ticket: T) => T> {
  const rows = await allWaitingRows(ownerUserId).catch(() => []);
  return (ticket) =>
    applyWaiting(
      ticket,
      rows.filter((row) => row.target_id === ticket.id && row.kind !== 'ticket.step'),
    );
}

export async function readList(ownerUserId: string, list: TicketList): Promise<TicketView[]> {
  const database = await vrmsDb();
  const rows = await database.getAllAsync<Pick<CachedTicketRow, 'json' | 'pending_count'>>(
    `SELECT json, pending_count FROM vrms_tickets WHERE owner_user_id = ? AND ${LIST_FLAG[list]} = 1 ORDER BY sort_key`,
    ownerUserId,
  );
  const shown = await waitingMoves(ownerUserId);
  return rows.map((row) => shown({ ...(JSON.parse(row.json) as TicketView), pendingCount: row.pending_count ?? 0 }));
}

/** Every cached ticket of this person with the lists it sits in (search, the Today list). */
export async function readCachedTickets(
  ownerUserId: string,
): Promise<{ ticket: TicketView | TicketDetail; hasDetail: boolean; lists: TicketList[] }[]> {
  const database = await vrmsDb();
  const rows = await database.getAllAsync<CachedTicketRow>(
    'SELECT * FROM vrms_tickets WHERE owner_user_id = ? ORDER BY sort_key',
    ownerUserId,
  );
  const shown = await waitingMoves(ownerUserId);
  return rows.map((row) => ({
    ticket: shown({ ...(JSON.parse(row.json) as TicketView), pendingCount: row.pending_count ?? 0 }),
    hasDetail: row.has_detail === 1,
    lists: (Object.keys(LIST_FLAG) as TicketList[]).filter((list) => row[LIST_FLAG[list]] === 1),
  }));
}

export async function listFetchedAt(list: TicketList): Promise<string | null> {
  const database = await vrmsDb();
  const row = await database.getFirstAsync<{ value: string }>(
    'SELECT value FROM sync_metadata WHERE key = ?',
    LIST_FETCHED[list],
  );
  return row?.value ?? null;
}

export async function saveDetail(
  ownerUserId: string,
  detail: TicketDetail,
  fetchedAt: string = new Date().toISOString(),
): Promise<void> {
  const database = await vrmsDb();
  const existing = await readRow(database, detail.id);
  await writeRow(database, mergeDetail(existing, detail, { ownerUserId, fetchedAt }));
  ticketsChanged();
}

/** Changes one cached ticket's JSON in place (its flags, detail mark and times stay). */
export async function patchCachedTicket<T extends TicketView | TicketDetail>(
  ownerUserId: string,
  id: string,
  change: (ticket: T) => T,
): Promise<void> {
  const database = await vrmsDb();
  const row = await database.getFirstAsync<{ json: string }>(
    'SELECT json FROM vrms_tickets WHERE id = ? AND owner_user_id = ?',
    id,
    ownerUserId,
  );
  if (!row) return;
  const next = change(JSON.parse(row.json) as T);
  await database.runAsync('UPDATE vrms_tickets SET json = ? WHERE id = ? AND owner_user_id = ?', JSON.stringify(next), id, ownerUserId);
  ticketsChanged();
}

/** The cached copy of one ticket: the detail when fetched before, else the list copy. */
export async function readTicket(
  ownerUserId: string,
  id: string,
): Promise<{ ticket: TicketView | TicketDetail; hasDetail: boolean; fetchedAt: string } | null> {
  const database = await vrmsDb();
  const row = await database.getFirstAsync<CachedTicketRow>(
    'SELECT * FROM vrms_tickets WHERE id = ? AND owner_user_id = ?',
    id,
    ownerUserId,
  );
  if (!row) return null;
  return { ticket: JSON.parse(row.json), hasDetail: row.has_detail === 1, fetchedAt: row.fetched_at };
}

/**
 * Child 0001 AC-1 and child 0002 AC-9: My tickets rows, then the first Done page, with no
 * current detail, in list order, at most `limit`.
 */
export async function idsNeedingDetail(ownerUserId: string, limit: number): Promise<string[]> {
  const database = await vrmsDb();
  const rows = await database.getAllAsync<{ id: string }>(
    `SELECT id FROM vrms_tickets
     WHERE owner_user_id = ? AND has_detail = 0 AND (in_mine = 1 OR (in_done = 1 AND sort_key < ?))
     ORDER BY in_mine DESC, sort_key LIMIT ?`,
    ownerUserId,
    PAGE_SIZE,
    limit,
  );
  return rows.map((row) => row.id);
}

/** How old a known fix of an open ticket gets before it is fetched again (spec 0044 AC-47). */
const FIX_STALE_MS = 15 * 60_000;

/**
 * The known fixes to fetch: linked by a cached detail and missing on the phone or saved before
 * cache version 4 (AC-24), or linked by an open ticket and older than 15 minutes (spec 0044
 * AC-47, so a new Unsafe flag or version arrives).
 */
export async function entryIdsNeedingCopy(ownerUserId: string, now: Date = new Date()): Promise<string[]> {
  const database = await vrmsDb();
  const rows = await database.getAllAsync<{ json: string; in_mine: number }>(
    'SELECT json, in_mine FROM vrms_tickets WHERE owner_user_id = ? AND has_detail = 1',
    ownerUserId,
  );
  const tickets = rows.map((row) => ({ ...(JSON.parse(row.json) as TicketView), open: row.in_mine === 1 }));
  const linked = linkedEntryIds(tickets);
  const open = linkedEntryIds(tickets.filter((ticket) => ticket.open));
  const have = await database.getAllAsync<{ id: string; json: string; fetched_at: string }>(
    'SELECT id, json, fetched_at FROM vrms_knowledge_entries WHERE owner_user_id = ?',
    ownerUserId,
  );
  for (const entry of have) {
    const outdated = (JSON.parse(entry.json) as KnowledgeEntryDetail).version === undefined;
    const stale = open.has(entry.id) && now.getTime() - new Date(entry.fetched_at).getTime() > FIX_STALE_MS;
    if (!outdated && !stale) linked.delete(entry.id);
  }
  return [...linked];
}

// --- The known fix copies (AC-24) ---

export async function saveKnowledgeEntry(
  ownerUserId: string,
  entry: KnowledgeEntryDetail,
  fetchedAt: string = new Date().toISOString(),
): Promise<void> {
  const database = await vrmsDb();
  await database.runAsync(
    'INSERT OR REPLACE INTO vrms_knowledge_entries (id, owner_user_id, json, fetched_at) VALUES (?, ?, ?, ?)',
    entry.id,
    ownerUserId,
    JSON.stringify(entry),
    fetchedAt,
  );
}

/** A 404 means the entry is gone or not readable: drop the copy too. */
export async function dropKnowledgeEntry(ownerUserId: string, id: string): Promise<void> {
  const database = await vrmsDb();
  await database.runAsync('DELETE FROM vrms_knowledge_entries WHERE id = ? AND owner_user_id = ?', id, ownerUserId);
}

export async function readKnowledgeEntry(
  ownerUserId: string,
  id: string,
): Promise<{ entry: KnowledgeEntryDetail; fetchedAt: string } | null> {
  const database = await vrmsDb();
  const row = await database.getFirstAsync<{ json: string; fetched_at: string }>(
    'SELECT json, fetched_at FROM vrms_knowledge_entries WHERE id = ? AND owner_user_id = ?',
    id,
    ownerUserId,
  );
  return row ? { entry: JSON.parse(row.json) as KnowledgeEntryDetail, fetchedAt: row.fetched_at } : null;
}

/** Every known fix saved on this phone: what the Knowledge base lists offline (spec 0044 AC-47). */
export async function readKnowledgeEntries(ownerUserId: string): Promise<KnowledgeEntryDetail[]> {
  const database = await vrmsDb();
  const rows = await database.getAllAsync<{ json: string }>('SELECT json FROM vrms_knowledge_entries WHERE owner_user_id = ?', ownerUserId);
  return rows.map((row) => JSON.parse(row.json) as KnowledgeEntryDetail);
}

// --- The chief's transfer queue (AC-25) ---

/** Replaced on each refresh, in one transaction. */
export async function saveTransferQueue(
  ownerUserId: string,
  queue: TransferQueue,
  fetchedAt: string = new Date().toISOString(),
): Promise<void> {
  const database = await vrmsDb();
  await vrmsTransaction(database, async () => {
    await database.runAsync('DELETE FROM vrms_transfer_requests WHERE owner_user_id = ?', ownerUserId);
    for (const item of queue.items) {
      await database.runAsync(
        'INSERT OR REPLACE INTO vrms_transfer_requests (id, owner_user_id, json, fetched_at) VALUES (?, ?, ?, ?)',
        item.id,
        ownerUserId,
        JSON.stringify(item),
        fetchedAt,
      );
    }
    await database.runAsync(
      'INSERT OR REPLACE INTO sync_metadata (key, value) VALUES (?, ?)',
      'vrms_transfers_meta',
      JSON.stringify({ waitingCount: queue.waitingCount, fetchedAt }),
    );
  });
}

/** AC-29: a request decided on this phone leaves the offline copy at once. */
export async function dropTransferRequest(ownerUserId: string, requestId: string): Promise<void> {
  const database = await vrmsDb();
  await vrmsTransaction(database, async () => {
    const gone = await database.runAsync('DELETE FROM vrms_transfer_requests WHERE id = ? AND owner_user_id = ?', requestId, ownerUserId);
    if (!gone.changes) return;
    const meta = await database.getFirstAsync<{ value: string }>('SELECT value FROM sync_metadata WHERE key = ?', 'vrms_transfers_meta');
    if (!meta) return;
    const parsed = JSON.parse(meta.value) as { waitingCount: number; fetchedAt: string };
    await database.runAsync(
      'INSERT OR REPLACE INTO sync_metadata (key, value) VALUES (?, ?)',
      'vrms_transfers_meta',
      JSON.stringify({ ...parsed, waitingCount: Math.max(0, parsed.waitingCount - 1) }),
    );
  });
}

export async function readTransferQueue(ownerUserId: string): Promise<(TransferQueue & { fetchedAt: string | null }) | null> {
  const database = await vrmsDb();
  const meta = await readMeta<{ waitingCount: number; fetchedAt: string }>('vrms_transfers_meta');
  if (!meta) return null;
  const rows = await database.getAllAsync<{ json: string }>(
    'SELECT json FROM vrms_transfer_requests WHERE owner_user_id = ?',
    ownerUserId,
  );
  const items = rows
    .map((row) => JSON.parse(row.json) as TransferQueueItem)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return { items, waitingCount: meta.waitingCount, fetchedAt: meta.fetchedAt };
}

// --- VRMS keys in sync_metadata (child 0002's data model) ---

export async function readMeta<T>(key: VrmsMetaKey): Promise<T | null> {
  const database = await vrmsDb();
  const row = await database.getFirstAsync<{ value: string }>('SELECT value FROM sync_metadata WHERE key = ?', key);
  if (!row) return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

export async function writeMeta(key: VrmsMetaKey, value: unknown): Promise<void> {
  const database = await vrmsDb();
  await database.runAsync('INSERT OR REPLACE INTO sync_metadata (key, value) VALUES (?, ?)', key, JSON.stringify(value));
}

/** Sign out: every VRMS row and key goes, beside VMMS's clearDatabase(). The outbox has its own clear. */
export async function clearVrmsData(): Promise<void> {
  const database = await vrmsDb();
  await vrmsTransaction(database, async () => {
    await database.runAsync('DELETE FROM vrms_tickets');
    await database.runAsync('DELETE FROM vrms_transfer_requests');
    await database.runAsync('DELETE FROM vrms_knowledge_entries');
    await deletePersonKeys(database);
  });
  vrmsDataCleared();
}

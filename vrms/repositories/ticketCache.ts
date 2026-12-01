import type { SQLiteDatabase } from 'expo-sqlite';

import { getDatabase } from '../../database/database';
import {
  VRMS_SCHEMA_VERSION,
  mergeDetail,
  mergeListItem,
  sortKeyFor,
  type CachedTicketRow,
} from '../logic/cacheRules';
import type { TicketDetail, TicketView } from '../types';

// VRMS spec 0035, cross child contract: VRMS's tables live in VMMS's `vmms_mobile.db`, created
// here with CREATE TABLE IF NOT EXISTS and versioned by the `vrms_schema_version` row in
// `sync_metadata`, never by VMMS's PRAGMA user_version.

const META_MINE_FETCHED = 'vrms_mine_fetched_at';
const META_HISTORY_FETCHED = 'vrms_history_fetched_at';

let ready: Promise<SQLiteDatabase> | null = null;

export async function ensureVrmsTables(db?: SQLiteDatabase): Promise<SQLiteDatabase> {
  const database = db ?? (await getDatabase());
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
  `);
  // Version 2 (child 0001): the waiting count on each cached ticket
  const columns = await database.getAllAsync<{ name: string }>('PRAGMA table_info(vrms_tickets)');
  if (!columns.some((column) => column.name === 'pending_count')) {
    await database.execAsync('ALTER TABLE vrms_tickets ADD COLUMN pending_count INTEGER NOT NULL DEFAULT 0');
  }
  await database.runAsync(
    'INSERT OR REPLACE INTO sync_metadata (key, value) VALUES (?, ?)',
    'vrms_schema_version',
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
      (id, owner_user_id, json, has_detail, in_mine, in_history, sort_key, updated_at, fetched_at, pending_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?,
        (SELECT COUNT(*) FROM sync_outbox WHERE target_id = ? AND owner_user_id = ? AND state <> 'not_applied'))`,
    row.id,
    row.owner_user_id,
    row.json,
    row.has_detail,
    row.in_mine,
    row.in_history,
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

/** Rows another person cached on this phone go at sign in. */
export async function pruneOtherOwners(ownerUserId: string): Promise<void> {
  const database = await vrmsDb();
  await database.runAsync('DELETE FROM vrms_tickets WHERE owner_user_id <> ?', ownerUserId);
}

export type TicketList = 'mine' | 'history';

const LIST_FLAG: Record<TicketList, 'in_mine' | 'in_history'> = {
  mine: 'in_mine',
  history: 'in_history',
};
const LIST_FETCHED: Record<TicketList, string> = {
  mine: META_MINE_FETCHED,
  history: META_HISTORY_FETCHED,
};

/** Write one page of a list (AC-5, AC-14). Page 1 replaces that list's flags in the same transaction. */
export async function saveListPage(
  ownerUserId: string,
  list: TicketList,
  page: number,
  items: TicketView[],
  fetchedAt: string = new Date().toISOString(),
): Promise<void> {
  const database = await vrmsDb();
  await database.withTransactionAsync(async () => {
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
    await database.runAsync(
      'INSERT OR REPLACE INTO sync_metadata (key, value) VALUES (?, ?)',
      LIST_FETCHED[list],
      fetchedAt,
    );
  });
}

export async function readList(ownerUserId: string, list: TicketList): Promise<TicketView[]> {
  const database = await vrmsDb();
  const rows = await database.getAllAsync<Pick<CachedTicketRow, 'json' | 'pending_count'>>(
    `SELECT json, pending_count FROM vrms_tickets WHERE owner_user_id = ? AND ${LIST_FLAG[list]} = 1 ORDER BY sort_key`,
    ownerUserId,
  );
  return rows.map((row) => ({ ...(JSON.parse(row.json) as TicketView), pendingCount: row.pending_count ?? 0 }));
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

/** Child 0001, AC-1: My tickets rows with no current detail, in list order, at most `limit`. */
export async function idsNeedingDetail(ownerUserId: string, limit: number): Promise<string[]> {
  const database = await vrmsDb();
  const rows = await database.getAllAsync<{ id: string }>(
    'SELECT id FROM vrms_tickets WHERE owner_user_id = ? AND in_mine = 1 AND has_detail = 0 ORDER BY sort_key LIMIT ?',
    ownerUserId,
    limit,
  );
  return rows.map((row) => row.id);
}

/** Sign out: every VRMS row goes, beside VMMS's clearDatabase(). */
export async function clearVrmsData(): Promise<void> {
  const database = await vrmsDb();
  await database.runAsync('DELETE FROM vrms_tickets');
  await database.runAsync(
    'DELETE FROM sync_metadata WHERE key IN (?, ?)',
    META_MINE_FETCHED,
    META_HISTORY_FETCHED,
  );
}

import * as SQLite from "expo-sqlite";

import { DATABASE_NAME } from "./tables";

/** How long a write waits for another connection's write lock before it fails. */
export const BUSY_TIMEOUT_MS = 5000;
export const BUSY_TIMEOUT_SQL = `PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`;

type Open = () => Promise<SQLite.SQLiteDatabase>;
const openOwnConnection: Open = () => SQLite.openDatabaseAsync(DATABASE_NAME, { useNewConnection: true });

let chain: Promise<unknown> = Promise.resolve();

/**
 * Build 5 (S10): a Maintenance write transaction on its own connection, one at a time.
 *
 * expo-sqlite's withExclusiveTransactionAsync opens a new connection with no busy timeout (the
 * default is 0) and a deferred BEGIN, so while Repairs held the write lock on the shared
 * connection a Maintenance sync failed at once with "database is locked" ("Maintenance didn't
 * sync"). Here the connection waits up to 5 s for the lock, and BEGIN IMMEDIATE takes it before
 * any read, so the transaction never fails half way when it turns into a write.
 */
export function withWriteTransaction(
  task: (connection: SQLite.SQLiteDatabase) => Promise<void>,
  open: Open = openOwnConnection,
): Promise<void> {
  const run = chain.then(async () => {
    const connection = await open();
    try {
      await connection.execAsync(BUSY_TIMEOUT_SQL);
      await connection.execAsync("BEGIN IMMEDIATE");
      try {
        await task(connection);
        await connection.execAsync("COMMIT");
      } catch (error) {
        await connection.execAsync("ROLLBACK").catch(() => undefined);
        throw error;
      }
    } finally {
      await connection.closeAsync().catch(() => undefined);
    }
  });
  chain = run.catch(() => undefined);
  return run;
}

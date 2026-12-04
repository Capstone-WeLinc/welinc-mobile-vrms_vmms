import type { SQLiteDatabase } from 'expo-sqlite';

// VRMS shares the app's one SQLite connection with Maintenance. expo-sqlite's
// withTransactionAsync is a bare BEGIN ... COMMIT on that connection, so two at once (My
// tickets and Done saving their pages side by side) fail with "cannot start a transaction
// within a transaction", and the loser's ROLLBACK ends the winner's transaction too: both
// lists then reported a load failure though the server had answered. Every VRMS transaction
// runs through this one queue instead. BEGIN IMMEDIATE takes the write lock up front, so a
// Maintenance sync writing on its own connection makes it wait (busy_timeout) rather than
// fail half way.

let chain: Promise<unknown> = Promise.resolve();

/** One VRMS transaction at a time on the shared connection; rolls back on failure. */
export function vrmsTransaction<T>(database: SQLiteDatabase, task: () => Promise<T>): Promise<T> {
  const run = chain.then(async () => {
    await database.execAsync('BEGIN IMMEDIATE');
    try {
      const result = await task();
      await database.execAsync('COMMIT');
      return result;
    } catch (error) {
      await database.execAsync('ROLLBACK').catch(() => undefined);
      throw error;
    }
  });
  chain = run.catch(() => undefined);
  return run;
}

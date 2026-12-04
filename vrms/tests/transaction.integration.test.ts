// Build 5, R1: VRMS transactions on the shared connection run one at a time, so two lists
// saving side by side never meet in "cannot start a transaction within a transaction".
import { vrmsTransaction } from "../repositories/transaction";

/** A connection that refuses a second BEGIN while one is open, like SQLite. */
function fakeDb() {
  const log: string[] = [];
  let open = false;
  const db = {
    execAsync: async (sql: string) => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      if (sql.startsWith("BEGIN")) {
        if (open) throw new Error("cannot start a transaction within a transaction");
        open = true;
      }
      if (sql === "COMMIT" || sql === "ROLLBACK") {
        if (!open) throw new Error("cannot commit - no transaction is active");
        open = false;
      }
      log.push(sql);
    },
  };
  return { db, log };
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 5));

test("two transactions started together run one after the other", async () => {
  const { db, log } = fakeDb();
  await Promise.all([
    vrmsTransaction(db as never, async () => { log.push("mine"); await pause(); }),
    vrmsTransaction(db as never, async () => { log.push("done"); await pause(); }),
  ]);
  expect(log).toEqual(["BEGIN IMMEDIATE", "mine", "COMMIT", "BEGIN IMMEDIATE", "done", "COMMIT"]);
});

test("a failed transaction rolls back alone and the next one still commits", async () => {
  const { db, log } = fakeDb();
  const failing = vrmsTransaction(db as never, async () => { throw new Error("disk full"); });
  const next = vrmsTransaction(db as never, async () => 7);
  await expect(failing).rejects.toThrow("disk full");
  await expect(next).resolves.toBe(7);
  expect(log).toEqual(["BEGIN IMMEDIATE", "ROLLBACK", "BEGIN IMMEDIATE", "COMMIT"]);
});

import { withWriteTransaction } from "../database/writeTransaction";

jest.mock("expo-sqlite", () => ({ openDatabaseAsync: jest.fn() }));

function fakeConnection(log: string[], failOn?: string) {
  return async () => ({
    execAsync: jest.fn(async (sql: string) => {
      log.push(sql);
      if (sql === failOn) throw new Error("database is locked");
    }),
    closeAsync: jest.fn(async () => {
      log.push("close");
    }),
  }) as never;
}

test("a Maintenance write waits for the lock, takes it up front and runs one at a time", async () => {
  const log: string[] = [];
  const open = fakeConnection(log);
  await Promise.all([
    withWriteTransaction(async () => void log.push("sync"), open),
    withWriteTransaction(async () => void log.push("clear"), open),
  ]);
  expect(log).toEqual([
    "PRAGMA busy_timeout = 5000", "BEGIN IMMEDIATE", "sync", "COMMIT", "close",
    "PRAGMA busy_timeout = 5000", "BEGIN IMMEDIATE", "clear", "COMMIT", "close",
  ]);
});

test("a failed task rolls back, closes its connection and leaves the queue working", async () => {
  const log: string[] = [];
  const open = fakeConnection(log);
  await expect(withWriteTransaction(async () => { throw new Error("bad row"); }, open)).rejects.toThrow("bad row");
  await withWriteTransaction(async () => void log.push("next"), open);
  expect(log).toEqual([
    "PRAGMA busy_timeout = 5000", "BEGIN IMMEDIATE", "ROLLBACK", "close",
    "PRAGMA busy_timeout = 5000", "BEGIN IMMEDIATE", "next", "COMMIT", "close",
  ]);
});

test("a lock still held after the wait fails the write without running the task", async () => {
  const log: string[] = [];
  const task = jest.fn(async () => undefined);
  await expect(withWriteTransaction(task, fakeConnection(log, "BEGIN IMMEDIATE"))).rejects.toThrow("database is locked");
  expect(task).not.toHaveBeenCalled();
  expect(log.at(-1)).toBe("close");
});

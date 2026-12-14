// Smoke test for the over the air update: phones on build 7 (database version 11) run the
// version 12 upgrade (8c48f23, maintenance_schedules.startedAt) on their first start of the update.
// A real SQLite (node:sqlite) stands in for expo-sqlite, so the SQL itself runs.
import { createTables } from "../database/database";
import { DATABASE_VERSION } from "../database/tables";

jest.mock("expo-sqlite", () => ({ openDatabaseAsync: jest.fn() }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require("node:sqlite") as {
  DatabaseSync: new (path: string) => {
    exec(sql: string): void;
    prepare(sql: string): { get(...args: unknown[]): unknown; all(...args: unknown[]): unknown[]; run(...args: unknown[]): unknown };
  };
};

/** The few expo-sqlite calls the migration makes, on a real in memory database. */
function realDb() {
  const db = new DatabaseSync(":memory:");
  const plain = <T>(row: unknown) => (row ? ({ ...(row as object) } as T) : null);
  return {
    raw: db,
    execAsync: async (sql: string) => db.exec(sql),
    runAsync: async (sql: string, ...args: unknown[]) => db.prepare(sql).run(...args),
    getFirstAsync: async <T>(sql: string, ...args: unknown[]) => plain<T>(db.prepare(sql).get(...args)),
    getAllAsync: async <T>(sql: string, ...args: unknown[]) => db.prepare(sql).all(...args).map((row) => plain<T>(row) as T),
  };
}

const columns = (db: ReturnType<typeof realDb>, table: string) =>
  (db.raw.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((row) => row.name);
const version = (db: ReturnType<typeof realDb>) => (db.raw.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;

test("a new install is at version 13 without retired maintenance fields", async () => {
  const db = realDb();
  await createTables(db as never);
  expect(DATABASE_VERSION).toBe(13);
  expect(version(db)).toBe(13);
  expect(columns(db, "maintenance_schedules")).toContain("startedAt");
  expect(columns(db, "maintenance_schedules")).not.toContain("maintenanceDefects");
  expect(columns(db, "checklist_items")).not.toContain("safetyCritical");
});

test("a version 12 phone drops retired fields and preserves work-order progress", async () => {
  const db = realDb();
  await createTables(db as never);
  db.raw.exec("ALTER TABLE maintenance_schedules ADD COLUMN maintenanceDefects TEXT");
  db.raw.exec("ALTER TABLE checklist_items ADD COLUMN safetyCritical INTEGER NOT NULL DEFAULT 0");
  db.raw.exec("PRAGMA user_version = 12");
  db.raw.exec("INSERT INTO maintenance_schedules (id, workOrderNumber, vehicleId, title, status, priority, workOrderProgress, maintenanceDefects, createdAt, updatedAt) VALUES ('m1', 'WO-1', 'v1', 'Oil change', 'IN_PROGRESS', 'HIGH', '{\"pending\":true}', '[{\"finding\":\"old\"}]', '2026-12-10T02:00:00.000Z', '2026-12-10T02:00:00.000Z')");

  await createTables(db as never);

  expect(version(db)).toBe(13);
  expect(columns(db, "maintenance_schedules")).not.toContain("maintenanceDefects");
  expect(columns(db, "checklist_items")).not.toContain("safetyCritical");
  expect(db.raw.prepare("SELECT id, workOrderProgress FROM maintenance_schedules").all().map((row) => ({ ...(row as object) }))).toEqual([
    { id: "m1", workOrderProgress: '{"pending":true}' },
  ]);
});

test("a build 7 phone (version 11) upgrades in place and keeps its work orders and their progress", async () => {
  const db = realDb();
  await createTables(db as never);
  // Back to what build 7 left: no startedAt, version 11, one work order with saved progress
  db.raw.exec("ALTER TABLE maintenance_schedules DROP COLUMN startedAt");
  db.raw.exec("PRAGMA user_version = 11");
  expect(columns(db, "maintenance_schedules")).not.toContain("startedAt");
  const vehicleColumns = columns(db, "vehicles");
  const now = "2026-12-10T02:00:00.000Z";
  const vehicle: Record<string, unknown> = { id: "v1", plateNumber: "NCV 3390", createdAt: now, updatedAt: now };
  const required = (db.raw.prepare("PRAGMA table_info(vehicles)").all() as { name: string; notnull: number; dflt_value: unknown }[])
    .filter((column) => column.notnull && column.dflt_value === null && !(column.name in vehicle));
  for (const column of required) vehicle[column.name] = column.name.toLowerCase().includes("year") ? 2020 : column.name === "status" ? "AVAILABLE" : "x";
  const keys = Object.keys(vehicle).filter((key) => vehicleColumns.includes(key));
  db.raw.prepare(`INSERT INTO vehicles (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`).run(...keys.map((key) => vehicle[key] as never));
  db.raw
    .prepare(
      `INSERT INTO maintenance_schedules (id, workOrderNumber, vehicleId, title, status, priority, workOrderProgress, createdAt, updatedAt)
       VALUES ('m1', 'WO-1', 'v1', 'Oil change', 'IN_PROGRESS', 'HIGH', '{"pending":true}', ?, ?)`,
    )
    .run(now, now);

  await createTables(db as never);

  expect(version(db)).toBe(13);
  expect(columns(db, "maintenance_schedules")).toContain("startedAt");
  expect(db.raw.prepare("SELECT id, status, workOrderProgress, startedAt FROM maintenance_schedules").all().map((row) => ({ ...(row as object) }))).toEqual([
    { id: "m1", status: "IN_PROGRESS", workOrderProgress: '{"pending":true}', startedAt: null },
  ]);

  // A second start changes nothing
  await createTables(db as never);
  expect(version(db)).toBe(13);
  expect((db.raw.prepare("SELECT COUNT(*) AS n FROM maintenance_schedules").get() as { n: number }).n).toBe(1);
});

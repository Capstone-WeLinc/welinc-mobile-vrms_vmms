// VRMS spec 0035 child 0002, AC-39 and the tab rules: cache version 3, the independent list
// flags, the drop rule, and the tab strip decided from the permission keys.
import { canDropTicket, linkedEntryIds, mergeDetail, mergeListItem, VRMS_SCHEMA_VERSION, type CachedTicketRow } from "../logic/cacheRules";
import { firstTab, permissionsChanged, repairTabs, showsToCheck, showsTransferQueue } from "../logic/permissions";
import { ensureVrmsTables } from "../repositories/ticketCache";
import type { VrmsPermissions } from "../types";

// Hoisted above the imports by babel-jest; the fake database is passed in
jest.mock("../../database/database", () => ({ getDatabase: jest.fn() }));

/** A version 2 database: vrms_tickets without the version 3 columns, one queued outbox row. */
function versionTwoDb() {
  const columns: Record<string, string[]> = {
    vrms_tickets: ["id", "owner_user_id", "json", "has_detail", "in_mine", "in_history", "sort_key", "updated_at", "fetched_at", "pending_count"],
  };
  const outbox = [{ id: "row-1", kind: "ticket.step" }];
  const metadata = new Map<string, string>([["vrms_schema_version", "2"]]);
  const statements: string[] = [];
  const db = {
    execAsync: async (sql: string) => {
      statements.push(sql);
      const alter = /ALTER TABLE (\w+) ADD COLUMN (\w+)/.exec(sql);
      if (alter) columns[alter[1]].push(alter[2]);
      if (/DROP|DELETE/i.test(sql)) throw new Error(`unexpected destructive statement: ${sql}`);
    },
    getAllAsync: async (sql: string) => {
      const table = /PRAGMA table_info\((\w+)\)/.exec(sql)?.[1];
      return (columns[table ?? ""] ?? []).map((name) => ({ name }));
    },
    runAsync: async (sql: string, key: string, value: string) => {
      statements.push(sql);
      if (sql.includes("sync_metadata")) metadata.set(key, value);
    },
  };
  return { db, columns, outbox, metadata, statements };
}

test("a version 2 database upgrades to the current version in place and keeps its outbox", async () => {
  const fake = versionTwoDb();
  await ensureVrmsTables(fake.db as never);
  expect(fake.columns.vrms_tickets).toEqual(expect.arrayContaining(["in_signoff", "in_done"]));
  expect(fake.metadata.get("vrms_schema_version")).toBe(String(VRMS_SCHEMA_VERSION));
  expect(VRMS_SCHEMA_VERSION).toBe(5);
  expect(fake.outbox).toHaveLength(1);
  const created = fake.statements.join("\n");
  expect(created).toContain("CREATE TABLE IF NOT EXISTS vrms_transfer_requests");
  expect(created).toContain("CREATE TABLE IF NOT EXISTS vrms_knowledge_entries");
});

test("running the upgrade twice adds no column twice", async () => {
  const fake = versionTwoDb();
  await ensureVrmsTables(fake.db as never);
  await ensureVrmsTables(fake.db as never);
  const count = (name: string) => fake.columns.vrms_tickets.filter((column) => column === name).length;
  expect(count("in_signoff")).toBe(1);
  expect(count("in_done")).toBe(1);
  expect(count("pending_count")).toBe(1);
});

function row(overrides: Partial<CachedTicketRow> = {}): CachedTicketRow {
  return {
    id: "t1",
    owner_user_id: "u1",
    json: JSON.stringify({ id: "t1" }),
    has_detail: 0,
    in_mine: 1,
    in_history: 0,
    in_signoff: 0,
    in_done: 0,
    sort_key: 0,
    updated_at: "2026-12-03T00:00:00.000Z",
    fetched_at: "2026-12-03T00:00:00.000Z",
    ...overrides,
  };
}

const item = { id: "t1", updatedAt: "2026-12-03T00:00:00.000Z" } as never;
const at = "2026-12-03T01:00:00.000Z";

test("each list sets only its own flag and keeps the others", () => {
  const done = mergeListItem(row(), item, { ownerUserId: "u1", list: "done", sortKey: 0, fetchedAt: at });
  expect(done).toMatchObject({ in_mine: 1, in_done: 1, in_signoff: 0, in_history: 0 });
  const signoff = mergeListItem(done, item, { ownerUserId: "u1", list: "signoff", sortKey: 3, fetchedAt: at });
  expect(signoff).toMatchObject({ in_mine: 1, in_done: 1, in_signoff: 1 });
});

test("a detail keeps every list flag", () => {
  const detail = mergeDetail(row({ in_signoff: 1, in_done: 1 }), { id: "t1", updatedAt: at } as never, { ownerUserId: "u1", fetchedAt: at });
  expect(detail).toMatchObject({ in_mine: 1, in_signoff: 1, in_done: 1, has_detail: 1 });
});

test("a row written before version 3 reads its new flags as 0", () => {
  const old = row({ in_signoff: undefined, in_done: undefined });
  const next = mergeListItem(old, item, { ownerUserId: "u1", list: "mine", sortKey: 0, fetchedAt: at });
  expect(next).toMatchObject({ in_signoff: 0, in_done: 0 });
});

test("a ticket goes only when no list holds it and nothing is queued for it", () => {
  const none = { in_mine: 0, in_history: 0, in_signoff: 0, in_done: 0 };
  expect(canDropTicket(none, 0)).toBe(true);
  expect(canDropTicket(none, 1)).toBe(false);
  expect(canDropTicket({ ...none, in_done: 1 }, 0)).toBe(false);
  expect(canDropTicket({ ...none, in_signoff: 1 }, 0)).toBe(false);
  expect(canDropTicket({ ...none, in_history: 1 }, 0)).toBe(false);
});

test("the known fixes kept are the ones cached tickets link", () => {
  const ids = linkedEntryIds([
    { issues: [{ knowledgeEntry: { id: "k1" } }, { knowledgeEntry: null }] },
    { issues: [{ knowledgeEntry: { id: "k2" } }, { knowledgeEntry: { id: "k1" } }] },
    { issues: undefined },
  ] as never);
  expect([...ids].sort()).toEqual(["k1", "k2"]);
});

const perms = (keys: string[], inRoster = true): VrmsPermissions => ({ keys, version: 4, modules: {}, inRoster });
const CHIEF = ["ticket.verify", "ticket.view_all", "ticket.assign", "ticket.work"];

test("a mechanic sees To do, Waiting, Done", () => {
  expect(repairTabs(perms(["ticket.work"]))).toEqual(["toDo", "waiting", "done"]);
  expect(repairTabs(null)).toEqual(["toDo", "waiting", "done"]);
});

test("a chief gets To check, My work and Team, with transfers only with ticket.assign", () => {
  expect(repairTabs(perms([...CHIEF, "mechanics.view"]))).toEqual(["toCheck", "myWork", "team"]);
  expect(repairTabs(perms(CHIEF))).toEqual(["toCheck", "myWork"]);
  expect(showsTransferQueue(perms(CHIEF))).toBe(true);
  expect(showsTransferQueue(perms(["ticket.verify", "ticket.view_all"]))).toBe(false);
  expect(showsToCheck(perms(["ticket.verify"]))).toBe(false);
});

test("someone outside the roster has no jobs of their own", () => {
  expect(repairTabs(perms([...CHIEF, "mechanics.view"], false))).toEqual(["toCheck", "team"]);
  expect(repairTabs(perms(CHIEF, false))).toEqual(["toCheck"]);
  expect(repairTabs(perms(["ticket.work"], false))).toEqual([]);
});

test("the strip opens on its first tab", () => {
  expect(firstTab(repairTabs(perms(CHIEF)))).toBe("toCheck");
  expect(firstTab(repairTabs(perms(["ticket.work"])))).toBe("toDo");
  expect(firstTab([])).toBeNull();
});

test("a changed permissions version refreshes the tab", () => {
  expect(permissionsChanged(null, perms([]))).toBe(true);
  expect(permissionsChanged(perms(["a", "b"]), perms(["b", "a"]))).toBe(false);
  // A new role, roster place or garage keeps the matrix version
  expect(permissionsChanged(perms([]), perms(["x"]))).toBe(true);
  expect(permissionsChanged(perms([]), { ...perms([]), inRoster: !perms([]).inRoster })).toBe(true);
  expect(permissionsChanged(perms([]), { ...perms([]), garages: { all: false, items: [{ id: "g1", name: "Marikina" }] } })).toBe(true);
  expect(permissionsChanged({ ...perms([]), version: 3 }, perms([]))).toBe(true);
});

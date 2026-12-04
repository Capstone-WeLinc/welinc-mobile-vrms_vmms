// VRMS spec 0035, AC-5 and AC-6: the pure rules behind the `vrms_tickets` cache.
import { freshnessLine, mergeDetail, mergeListItem, sortKeyFor, updatedLabel, type CachedTicketRow } from "../logic/cacheRules";

const item = (updatedAt: string) => ({ id: "t1", updatedAt, repairNumber: "R-1" }) as never;

function row(overrides: Partial<CachedTicketRow> = {}): CachedTicketRow {
  return {
    id: "t1",
    owner_user_id: "u1",
    json: JSON.stringify({ id: "t1", moves: [] }),
    has_detail: 1,
    in_mine: 1,
    in_history: 0,
    sort_key: 4,
    updated_at: "2026-12-01T00:00:00.000Z",
    fetched_at: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

const input = { ownerUserId: "u1", list: "mine" as const, sortKey: 0, fetchedAt: "2026-12-01T01:00:00.000Z" };

test("sort keys keep the server's order across pages", () => {
  expect(sortKeyFor(1, 0)).toBe(0);
  expect(sortKeyFor(2, 3)).toBe(23);
  expect(sortKeyFor(3, 0, 10)).toBe(20);
});

test("a list item with the same updatedAt keeps the cached detail", () => {
  const existing = row();
  const next = mergeListItem(existing, item(existing.updated_at), input);
  expect(next.json).toBe(existing.json);
  expect(next.has_detail).toBe(1);
  expect(next.sort_key).toBe(0);
});

test("a newer list item replaces the detail and marks it stale", () => {
  const next = mergeListItem(row(), item("2026-12-01T02:00:00.000Z"), input);
  expect(next.has_detail).toBe(0);
  expect(JSON.parse(next.json)).toMatchObject({ updatedAt: "2026-12-01T02:00:00.000Z" });
});

test("a list write keeps the other list's flag", () => {
  const next = mergeListItem(row({ in_mine: 0, in_history: 1 }), item("x"), input);
  expect(next).toMatchObject({ in_mine: 1, in_history: 1 });
  const fresh = mergeListItem(null, item("x"), { ...input, list: "history" });
  expect(fresh).toMatchObject({ in_mine: 0, in_history: 1, has_detail: 0 });
});

test("a detail write keeps the list flags and position", () => {
  const detail = { id: "t1", updatedAt: "y", moves: [] } as never;
  expect(mergeDetail(row(), detail, input)).toMatchObject({ has_detail: 1, in_mine: 1, sort_key: 4, updated_at: "y" });
  expect(mergeDetail(null, detail, input)).toMatchObject({ in_mine: 0, in_history: 0, sort_key: Number.MAX_SAFE_INTEGER });
});

test("the Updated label", () => {
  const now = new Date("2026-12-01T12:00:00.000Z");
  expect(updatedLabel(null, now)).toBeNull();
  expect(updatedLabel("2026-12-01T11:59:30.000Z", now)).toBe("Updated just now");
  expect(updatedLabel("2026-12-01T11:55:00.000Z", now)).toBe("Updated 5 min ago");
  expect(updatedLabel("2026-12-01T10:00:00.000Z", now)).toBe("Updated 2 h ago");
  expect(updatedLabel("2026-11-28T12:00:00.000Z", now)).toBe("Updated 3 d ago");
  expect(updatedLabel("2026-12-01T12:00:10.000Z", now)).toBe("Updated just now");
});

test("build 5, U-2: the list's age line shows only when it matters", () => {
  const now = new Date("2026-12-01T12:00:00.000Z");
  const line = (fetchedAt: string | null, failed = false, offline = false) => freshnessLine({ fetchedAt, failed, offline }, now);
  expect(line("2026-12-01T11:59:00.000Z")).toBeNull();
  expect(line("2026-12-01T11:48:00.000Z")).toBe("Updated 12 min ago");
  expect(line("2026-12-01T11:59:00.000Z", true)).toBe("Updated 1 min ago · Couldn't refresh");
  expect(line(null, true)).toBe("Couldn't refresh");
  expect(line("2026-12-01T11:48:00.000Z", true, true)).toBe("Updated 12 min ago");
  expect(line(null)).toBeNull();
});

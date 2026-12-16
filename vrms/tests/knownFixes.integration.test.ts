// VRMS spec 0044 AC-45 to AC-47: the phone's Known fixes rules, the two feedback outbox kinds and
// the known fix copies the phone fetches again.
import { appliesTo, canFlag, canSayWhy, canUseFix, usesText, madeForTruck, noteError, offersFor, rememberNotFollowed, saidReason } from "../logic/knownFixes";
import { sendBody } from "../logic/forms";
import { refusedTitle } from "../logic/refused";
import { entryIdsNeedingCopy } from "../repositories/ticketCache";
import { replayPass, type OutboxStore, type ReplayApi } from "../sync/replay";
import { failureOutcome, NO_LONGER_ON_TICKET, type OutboxRow } from "../sync/replayRules";
import type { TicketDetail, TicketIssue, VrmsPermissions } from "../types";

const mockDb = { execAsync: jest.fn(), runAsync: jest.fn(), getAllAsync: jest.fn() };
jest.mock("../../database/database", () => ({ getDatabase: async () => mockDb }));

const permissions = (...keys: string[]): VrmsPermissions => ({ keys, version: 1, modules: {}, inRoster: true });
const mechanic = permissions("knowledge.view", "knowledge.suggest");
const issue = (entryId: string | null) => ({ id: "i1", knowledgeEntry: entryId ? { id: entryId } : null }) as unknown as TicketIssue;
const ticket = (status: string, work = true) => ({ id: "t1", status, can: { work } }) as unknown as TicketDetail;

describe("buttons", () => {
  it("offers Use this fix only while the server still links, to the people working the ticket", () => {
    expect(canUseFix(ticket("IN_PROGRESS"), issue(null), "k1", mechanic)).toBe(true);
    expect(canUseFix(ticket("ASSIGNED"), issue("k2"), "k1", mechanic)).toBe(true);
    expect(canUseFix(ticket("IN_PROGRESS"), issue("k1"), "k1", mechanic)).toBe(false);
    expect(canUseFix(ticket("FOR_VERIFICATION"), issue(null), "k1", mechanic)).toBe(false);
    expect(canUseFix(ticket("IN_PROGRESS", false), issue(null), "k1", mechanic)).toBe(false);
    expect(canUseFix(ticket("IN_PROGRESS"), issue(null), "k1", permissions())).toBe(false);
  });

  it("asks why only on the linked fix, and hides feedback without the key or the module", () => {
    expect(canSayWhy(ticket("IN_PROGRESS"), issue("k1"), "k1", mechanic)).toBe(true);
    expect(canSayWhy(ticket("IN_PROGRESS"), issue("k2"), "k1", mechanic)).toBe(false);
    expect(canSayWhy(ticket("CANCELLED"), issue("k1"), "k1", mechanic)).toBe(false);
    expect(canFlag(permissions("knowledge.view"))).toBe(false);
    expect(canFlag({ ...mechanic, modules: { knowledge: false } })).toBe(false);
  });

  it("needs a note for Other and at least 5 characters when one is given", () => {
    expect(noteError("OTHER", " ")).toBe("Say what is wrong.");
    expect(noteError("UNSAFE", "")).toBeNull();
    expect(noteError("UNSAFE", "abc")).toBe("At least 5 characters.");
  });
});

describe("the fix's words", () => {
  const entry = {
    appliesTo: {
      truckModels: [{ label: "Isuzu Elf NKR" }],
      trucks: [
        { vehicleId: "v1", plate: "ABC 1234", model: "", retired: false },
        { vehicleId: "v2", plate: "OLD 1", model: "", retired: true },
      ],
    },
  };

  it("lists models, then pinned trucks that are not retired", () => {
    expect(appliesTo(entry)).toEqual({ models: "Isuzu Elf NKR", plates: ["ABC 1234"], all: false });
    expect(appliesTo({})).toEqual({ models: "", plates: [], all: true });
    expect(madeForTruck(entry, "v1")).toBe(true);
    expect(madeForTruck(entry, "v2")).toBe(false);
  });

  it("reads the headline and ranks at most five offers", () => {
    expect(usesText(null)).toBe("Not used yet");
    expect(usesText(0)).toBe("Not used yet");
    expect(usesText(1)).toBe("Used on 1 repair");
    expect(usesText(23)).toBe("Used on 23 repairs");
    const offers = offersFor(Array.from({ length: 7 }, (_, i) => ({ id: `k${i}` })));
    expect(offers).toHaveLength(5);
    expect(offers[0]).toEqual({ entryId: "k0", rank: 1, source: "WORD_SEARCH", surface: "PHONE" });
  });
});

describe("not followed in the send flow", () => {
  it("sends the reason only when the linked fix was not followed", () => {
    const form = { followedKnownFix: false, whatFixedIt: "Changed the seal", hours: null, notFollowedReason: "WRONG_PARTS" as const };
    const issues = [issue("k1")];
    expect(sendBody(issues, { i1: form }).resolutions[0]).toMatchObject({ followedKnownFix: false, notFollowedReason: "WRONG_PARTS" });
    expect(sendBody(issues, { i1: { ...form, followedKnownFix: true } }).resolutions[0]).not.toHaveProperty("notFollowedReason");
  });

  it("prefills what this phone said for the same fix only", () => {
    const said = rememberNotFollowed(null, { entryId: "k1", issueId: "i1", kind: "NOT_FOLLOWED", reason: "TOO_VAGUE" });
    expect(saidReason(said, issue("k1"))).toBe("TOO_VAGUE");
    expect(saidReason(said, issue("k2"))).toBeNull();
  });
});

describe("the outbox kinds", () => {
  const row = (kind: "knowledge.flag" | "knowledge.not_followed", target: string): OutboxRow => ({
    id: kind,
    system: "vrms",
    owner_user_id: "me",
    kind,
    target_id: target,
    payload: JSON.stringify({ entryId: "k1", kind: kind === "knowledge.flag" ? "FLAG" : "NOT_FOLLOWED", reason: "UNSAFE" }),
    base_status: null,
    file_path: null,
    state: "waiting",
    attempts: 0,
    next_try_at: "2026-12-10T00:00:00.000Z",
    last_error: null,
    created_at: "2026-12-10T00:00:00.000Z",
    updated_at: "2026-12-10T00:00:00.000Z",
  });

  it("sends a flag raised away from a ticket and a not followed reason, never reading a ticket", async () => {
    const rows = [row("knowledge.flag", "knowledge:k1"), row("knowledge.not_followed", "t1")];
    const removed: string[] = [];
    const store = {
      dueTickets: async () => ["knowledge:k1", "t1"],
      waitingRows: async (_owner: string, target: string) => rows.filter((one) => one.target_id === target),
      markSending: async () => undefined,
      remove: async (one: OutboxRow) => {
        removed.push(one.id);
      },
    } as unknown as OutboxStore;
    const feedback = jest.fn(async () => undefined);
    const result = await replayPass("me", store, { feedback } as unknown as ReplayApi, new Date("2026-12-10T01:00:00.000Z"));
    expect(feedback).toHaveBeenCalledTimes(2);
    expect(feedback).toHaveBeenCalledWith({ entryId: "k1", kind: "FLAG", reason: "UNSAFE" });
    expect(removed).toEqual(["knowledge.flag", "knowledge.not_followed"]);
    expect(result.sent).toBe(2);
  });

  it("retries without a connection and ends Not applied on a refusal", () => {
    expect(failureOutcome("knowledge.flag", undefined, null)).toMatchObject({ outcome: "retry" });
    expect(failureOutcome("knowledge.flag", 403, "You can't flag guides.")).toEqual({ outcome: "not_applied", reason: "You can't flag guides." });
    expect(failureOutcome("knowledge.not_followed", 403, "no")).toEqual({ outcome: "not_applied", reason: NO_LONGER_ON_TICKET });
    expect(failureOutcome("knowledge.not_followed", 400, "This issue is not linked to that guide.")).toEqual({ outcome: "not_applied", reason: "This issue is not linked to that guide." });
    expect(refusedTitle({ kind: "knowledge.flag", payload: "{}" }, { issues: [] })).toBe("Guide flag");
  });
});

describe("the copies fetched again (cache version 4)", () => {
  const NOW = new Date("2026-12-10T08:00:00.000Z");
  const linked = (...ids: string[]) => JSON.stringify({ issues: ids.map((id) => ({ knowledgeEntry: { id } })) });
  const copy = (id: string, minutes: number, version: number | undefined = 1) => ({
    id,
    json: JSON.stringify({ id, version }),
    fetched_at: new Date(NOW.getTime() - minutes * 60_000).toISOString(),
  });

  it("takes missing and old shape copies, and stale ones of open tickets only", async () => {
    mockDb.getAllAsync.mockImplementation(async (sql: string) => {
      if (sql.includes("table_info")) return [];
      if (sql.includes("FROM vrms_tickets")) {
        return [
          { json: linked("fresh", "stale", "missing", "old"), in_mine: 1 },
          { json: linked("done"), in_mine: 0 },
        ];
      }
      return [copy("fresh", 5), copy("stale", 20), { ...copy("old", 1), json: JSON.stringify({ id: "old" }) }, copy("done", 600)];
    });
    expect((await entryIdsNeedingCopy("me", NOW)).sort()).toEqual(["missing", "old", "stale"]);
  });
});

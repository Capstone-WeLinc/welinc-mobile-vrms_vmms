// VRMS spec 0035 child 0002, AC-38: the six new outbox kinds, their replay rules and the
// dependencies inside one ticket.
import { replayPass, type OutboxStore, type ReplayApi } from "../sync/replay";
import {
  STALE_STEPS_REASON,
  NO_LONGER_ON_TICKET,
  attachmentKindFor,
  canCancel,
  checklistDecision,
  failureOutcome,
  photoChangePlan,
  type OutboxKind,
  type OutboxRow,
} from "../sync/replayRules";
import type { TicketDetail } from "../types";

const OWNER = "u1";
const NOW = new Date("2026-12-03T06:00:00.000Z");
let seq = 0;

function row(kind: OutboxKind, payload: unknown, over: Partial<OutboxRow> = {}): OutboxRow {
  seq += 1;
  return {
    id: `row-${seq}`,
    system: "vrms",
    owner_user_id: OWNER,
    kind,
    target_id: "t1",
    payload: JSON.stringify(payload),
    base_status: null,
    file_path: null,
    state: "waiting",
    attempts: 0,
    next_try_at: "2026-12-03T00:00:00.000Z",
    last_error: null,
    created_at: `2026-12-03T00:00:${String(seq).padStart(2, "0")}.000Z`,
    updated_at: "2026-12-03T00:00:00.000Z",
    ...over,
  };
}

function fakeStore(rows: OutboxRow[]) {
  const saved: TicketDetail[] = [];
  const store: OutboxStore = {
    dueTickets: async (owner, now) => [
      ...new Set(rows.filter((r) => r.owner_user_id === owner && r.state === "waiting" && r.next_try_at <= now).map((r) => r.target_id)),
    ],
    waitingRows: async (owner, ticket) =>
      rows.filter((r) => r.owner_user_id === owner && r.target_id === ticket && r.state === "waiting").sort((a, b) => a.created_at.localeCompare(b.created_at)),
    markSending: async (id) => {
      rows.find((r) => r.id === id)!.state = "sending";
    },
    remove: async (r) => {
      rows.splice(rows.indexOf(r), 1);
    },
    retryLater: async (id, attempts, at, error) => {
      Object.assign(rows.find((r) => r.id === id)!, { state: "waiting", attempts, next_try_at: at, last_error: error });
    },
    notApplied: async (id, reason) => {
      Object.assign(rows.find((r) => r.id === id)!, { state: "not_applied", last_error: reason });
    },
    saveDetail: async (_owner, detail) => {
      saved.push(detail);
    },
    applyStep: async () => undefined,
  };
  return { store, saved };
}

function detail(checklistVersion = 2): TicketDetail {
  return {
    id: "t1",
    status: "IN_PROGRESS",
    updatedAt: "2026-12-03T05:00:00.000Z",
    issues: [{ id: "i1", checklistVersion, steps: [] }],
    transferRequest: null,
  } as unknown as TicketDetail;
}

function fakeApi(over: Partial<ReplayApi> = {}): ReplayApi & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    readTicket: async () => {
      calls.push("read");
      return detail();
    },
    move: async () => detail(),
    tick: async () => {
      calls.push("tick");
    },
    uploadPhoto: async () => {
      calls.push("photo");
    },
    saveChecklist: async (_id, body) => {
      calls.push(`checklist v${body.checklistVersion}`);
      return detail(body.checklistVersion + 1);
    },
    movePhoto: async (_id, body) => {
      calls.push(`move ${body.attachmentId} ${body.kind}`);
    },
    removePhoto: async (_id, body) => {
      calls.push(`remove ${body.attachmentId}`);
    },
    requestTransfer: async (_id, body) => {
      calls.push(`transfer ${body.reasonId}`);
    },
    withdrawTransfer: async (body) => {
      calls.push(`withdraw ${body.requestId}`);
    },
    suggest: async (body) => {
      calls.push(`suggest ${body.kind}`);
    },
    ...over,
  };
}

const refused = (status: number, code?: string) =>
  Object.assign(new Error("refused"), { status, code });
const checklist = (version: number) => row("ticket.checklist", { issueId: "i1", checklistVersion: version, steps: [{ id: "s1", text: "Check pads" }] });

describe("ticket.checklist (AC-22)", () => {
  it("sends on the version it was edited from and saves the answer", async () => {
    const rows = [checklist(2)];
    const { store, saved } = fakeStore(rows);
    const api = fakeApi();
    expect(await replayPass(OWNER, store, api, NOW)).toEqual({ sent: 1, notApplied: 0, waiting: 0 });
    expect(api.calls).toEqual(["read", "checklist v2"]);
    expect(saved.at(-1)?.issues[0].checklistVersion).toBe(3);
  });

  it("is Not applied when someone changed the steps meanwhile, without sending", async () => {
    const rows = [checklist(1)];
    const { store } = fakeStore(rows);
    const api = fakeApi();
    expect(await replayPass(OWNER, store, api, NOW)).toEqual({ sent: 0, notApplied: 1, waiting: 0 });
    expect(api.calls).toEqual(["read"]);
    expect(rows[0]).toMatchObject({ state: "not_applied", last_error: STALE_STEPS_REASON });
  });

  it("sends after the ticks queued before it", async () => {
    const rows = [row("ticket.step", { issueId: "i1", stepId: "s1", checked: true }), checklist(2)];
    const { store } = fakeStore(rows);
    const api = fakeApi();
    await replayPass(OWNER, store, api, NOW);
    expect(api.calls).toEqual(["tick", "read", "checklist v2"]);
  });

  it("a 409 STALE_CHECKLIST on the send itself is Not applied with the phone's words", async () => {
    const rows = [checklist(2)];
    const { store } = fakeStore(rows);
    await replayPass(OWNER, store, fakeApi({ saveChecklist: async () => Promise.reject(refused(409, "STALE_CHECKLIST")) }), NOW);
    expect(rows[0]).toMatchObject({ state: "not_applied", last_error: STALE_STEPS_REASON });
  });

  it("the decision refuses a missing issue too", () => {
    expect(checklistDecision({ issueId: "i1", checklistVersion: 2, steps: [] }, { checklistVersion: 2, steps: [] })).toMatchObject({ action: "send" });
    expect(checklistDecision({ issueId: "i1", checklistVersion: 2, steps: [] }, undefined)).toEqual({ action: "not_applied", reason: STALE_STEPS_REASON });
  });
});

describe("photo.move and photo.remove (AC-15)", () => {
  it("sends the server's kind for the group", async () => {
    const rows = [row("photo.move", { attachmentId: "a1", kind: attachmentKindFor("BEFORE") })];
    const { store } = fakeStore(rows);
    const api = fakeApi();
    await replayPass(OWNER, store, api, NOW);
    // The ticket is read again after it: a photo can unblock the next move
    expect(api.calls).toEqual(["move a1 VEHICLE_PHOTO", "read"]);
    expect(attachmentKindFor("AFTER")).toBe("PROOF");
  });

  it("a 404 on remove counts as done", async () => {
    const rows = [row("photo.remove", { attachmentId: "a1" })];
    const { store } = fakeStore(rows);
    const result = await replayPass(OWNER, store, fakeApi({ removePhoto: async () => Promise.reject(refused(404)) }), NOW);
    expect(result).toEqual({ sent: 1, notApplied: 0, waiting: 0 });
    expect(rows).toHaveLength(0);
  });

  it("a 404 on move is Not applied", () => {
    expect(failureOutcome("photo.move", 404, "Not found", null)).toEqual({ outcome: "not_applied", reason: "Not found" });
  });

  it("a protected Before photo or someone else's file shows the server's message", () => {
    expect(failureOutcome("photo.move", 409, "The Before photo is protected.", "BEFORE_PHOTO_PROTECTED")).toEqual({
      outcome: "not_applied",
      reason: "The Before photo is protected.",
    });
    expect(failureOutcome("photo.remove", 403, "Only the uploader may remove it.", "NOT_YOUR_FILE")).toEqual({
      outcome: "not_applied",
      reason: "Only the uploader may remove it.",
    });
  });

  it("a photo still queued is edited or deleted in place instead of queuing a change", () => {
    expect(photoChangePlan({ attachmentId: "a1" }, { group: "AFTER" })).toEqual({ action: "queue" });
    expect(photoChangePlan({ attachmentId: "a1" }, { remove: true })).toEqual({ action: "queue" });
    expect(photoChangePlan({ queuedRowId: "r1" }, { group: "BEFORE" })).toEqual({ action: "edit_queued", rowId: "r1", group: "BEFORE" });
    expect(photoChangePlan({ queuedRowId: "r1" }, { remove: true })).toEqual({ action: "delete_queued", rowId: "r1" });
  });
});

describe("transfer.request and transfer.withdraw (AC-21)", () => {
  it("sends, then reads the ticket so the Transfer asked card follows the server", async () => {
    const rows = [row("transfer.request", { reasonId: "r1", note: "Back pain" })];
    const { store, saved } = fakeStore(rows);
    const api = fakeApi();
    await replayPass(OWNER, store, api, NOW);
    expect(api.calls).toEqual(["transfer r1", "read"]);
    expect(saved).toHaveLength(1);
  });

  it("TRANSFER_DECIDED reads as the chief already decided", () => {
    expect(failureOutcome("transfer.withdraw", 409, "Already decided.", "TRANSFER_DECIDED")).toEqual({
      outcome: "not_applied",
      reason: "The chief already decided",
    });
  });

  it("TRANSFER_PENDING and TRANSFER_NOT_ALLOWED show the server's message", () => {
    expect(failureOutcome("transfer.request", 409, "A request already waits.", "TRANSFER_PENDING")).toEqual({
      outcome: "not_applied",
      reason: "A request already waits.",
    });
    expect(failureOutcome("transfer.request", 409, "Not on this ticket.", "TRANSFER_NOT_ALLOWED")).toMatchObject({ reason: "Not on this ticket." });
  });

  it("a finished ticket says so", () => {
    expect(failureOutcome("transfer.request", 409, "x", "TICKET_FINISHED")).toEqual({ outcome: "not_applied", reason: "This ticket is finished" });
  });

  it("a queued row can be cancelled until it starts sending", () => {
    expect(canCancel({ state: "waiting" })).toBe(true);
    expect(canCancel({ state: "not_applied" })).toBe(true);
    expect(canCancel({ state: "sending" })).toBe(false);
  });

  it("a 403 means you're no longer on the ticket", () => {
    expect(failureOutcome("transfer.request", 403, "Forbidden", null)).toEqual({ outcome: "not_applied", reason: NO_LONGER_ON_TICKET });
  });
});

describe("knowledge.suggestion (AC-23)", () => {
  it("sends", async () => {
    const rows = [row("knowledge.suggestion", { kind: "CHANGE", entryId: "k1", repairIssueId: "i1", body: "Add: torque the caliper bolts" })];
    const { store } = fakeStore(rows);
    const api = fakeApi();
    expect(await replayPass(OWNER, store, api, NOW)).toEqual({ sent: 1, notApplied: 0, waiting: 0 });
    expect(api.calls).toEqual(["suggest CHANGE"]);
  });

  it("any 4xx on replay is Not applied with the server's message", () => {
    expect(failureOutcome("knowledge.suggestion", 400, "The text is too short.", "VALIDATION_FAILED")).toEqual({
      outcome: "not_applied",
      reason: "The text is too short.",
    });
    expect(failureOutcome("knowledge.suggestion", 403, "The knowledge base is off.", null)).toEqual({
      outcome: "not_applied",
      reason: "The knowledge base is off.",
    });
  });
});

describe("the shared rules still hold for the new kinds", () => {
  it("no answer or a 5xx waits and keeps the ticket's order", async () => {
    const rows = [row("photo.move", { attachmentId: "a1", kind: "PROOF" }), row("knowledge.suggestion", { kind: "NEW_ENTRY", repairIssueId: "i1", body: "x".repeat(10) })];
    const { store } = fakeStore(rows);
    const api = fakeApi({ movePhoto: async () => Promise.reject(refused(503)) });
    expect(await replayPass(OWNER, store, api, NOW)).toEqual({ sent: 0, notApplied: 0, waiting: 2 });
    expect(rows[0]).toMatchObject({ state: "waiting", attempts: 1 });
    expect(api.calls).toEqual([]);
  });

  it("a Not applied change of a new kind does not stop the rest of the ticket", async () => {
    const rows = [checklist(1), row("photo.remove", { attachmentId: "a2" })];
    const { store } = fakeStore(rows);
    const api = fakeApi();
    expect(await replayPass(OWNER, store, api, NOW)).toEqual({ sent: 1, notApplied: 1, waiting: 0 });
    expect(api.calls).toEqual(["read", "remove a2", "read"]);
  });
});

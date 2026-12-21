// VRMS spec 0035 child 0001: the one rule, the in order replay per ticket and the retry steps.
import { replayPass, type OutboxStore, type ReplayApi } from "../sync/replay";
import { applyWaiting, effectiveBlock, waitingLabel, waitingMove } from "../sync/overlay";
import { runLimited } from "../sync/runLimited";
import {
  LATER_MOVE_REASON,
  NO_LONGER_ON_TICKET,
  failureOutcome,
  moveDecision,
  retryDelayMs,
  waitingPhotosByGroup,
  type OutboxRow,
} from "../sync/replayRules";
import type { TicketDetail } from "../types";

const OWNER = "u1";
let seq = 0;

function row(over: Partial<OutboxRow> & Pick<OutboxRow, "kind" | "target_id" | "payload">): OutboxRow {
  seq += 1;
  return {
    id: `row-${seq}`,
    system: "vrms",
    owner_user_id: OWNER,
    base_status: null,
    file_path: null,
    state: "waiting",
    attempts: 0,
    next_try_at: "2026-12-02T00:00:00.000Z",
    last_error: null,
    created_at: `2026-12-02T00:00:${String(seq).padStart(2, "0")}.000Z`,
    updated_at: "2026-12-02T00:00:00.000Z",
    ...over,
  };
}

const startWork = (ticket: string) =>
  row({ kind: "ticket.status", target_id: ticket, payload: JSON.stringify({ status: "IN_PROGRESS" }), base_status: "ASSIGNED" });
const tick = (ticket: string) =>
  row({ kind: "ticket.step", target_id: ticket, payload: JSON.stringify({ issueId: "i1", stepId: "s1", checked: true }) });
const photo = (ticket: string) =>
  row({ kind: "ticket.photo", target_id: ticket, payload: JSON.stringify({ group: "AFTER", takenAt: "2026-12-02T01:00:00.000Z" }), file_path: "file:///p.jpg" });

function fakeStore(rows: OutboxRow[]) {
  const log: string[] = [];
  const store: OutboxStore = {
    dueTickets: async (owner, now) => [
      ...new Set(rows.filter((r) => r.owner_user_id === owner && r.state === "waiting" && r.next_try_at <= now).map((r) => r.target_id)),
    ],
    waitingRows: async (owner, ticket) =>
      rows
        .filter((r) => r.owner_user_id === owner && r.target_id === ticket && r.state === "waiting")
        .sort((a, b) => a.created_at.localeCompare(b.created_at)),
    markSending: async (id) => {
      rows.find((r) => r.id === id)!.state = "sending";
    },
    remove: async (r) => {
      log.push(`sent ${r.kind}`);
      rows.splice(rows.indexOf(r), 1);
    },
    retryLater: async (id, attempts, at, error) => {
      Object.assign(rows.find((r) => r.id === id)!, { state: "waiting", attempts, next_try_at: at, last_error: error });
    },
    notApplied: async (id, reason) => {
      Object.assign(rows.find((r) => r.id === id)!, { state: "not_applied", last_error: reason });
    },
    saveDetail: async () => undefined,
    applyStep: async (_owner, ticket, step, checkedAt) => {
      log.push(`cached ${ticket} ${step.stepId} ${checkedAt ?? "unticked"}`);
    },
  };
  return { store, log };
}

function detail(status: string): TicketDetail {
  return { id: "t1", status, updatedAt: "2026-12-02T05:00:00.000Z" } as unknown as TicketDetail;
}

function fakeApi(over: Partial<ReplayApi> = {}): ReplayApi & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    readTicket: async () => detail("ASSIGNED"),
    move: async (_id, body) => {
      calls.push(`move ${String(body.status)} ${String(body.lastUpdatedAt)}`);
      return detail(String(body.status));
    },
    tick: async () => {
      calls.push("tick");
    },
    uploadPhoto: async (_id, file) => {
      calls.push(`photo ${file}`);
    },
    // Child 0002's kinds, tested in outboxKinds.integration.test.ts
    saveChecklist: async () => detail("IN_PROGRESS"),
    movePhoto: async () => undefined,
    removePhoto: async () => undefined,
    requestTransfer: async () => undefined,
    withdrawTransfer: async () => undefined,
    suggest: async () => undefined,
    ...over,
  };
}

const NOW = new Date("2026-12-02T06:00:00.000Z");

describe("the one rule (AC-6)", () => {
  it("sends from the status seen, counts the target as done, refuses anything else", () => {
    expect(moveDecision("ASSIGNED", "IN_PROGRESS", "ASSIGNED")).toEqual({ action: "send" });
    expect(moveDecision("IN_PROGRESS", "FOR_VERIFICATION", "FOR_VERIFICATION")).toEqual({ action: "done" });
    const refused = moveDecision("ASSIGNED", "IN_PROGRESS", "CANCELLED");
    expect(refused.action).toBe("not_applied");
    expect(refused.action === "not_applied" && refused.reason).toMatch(/^Not applied: the ticket is now /);
  });

  it("waits on no answer and 5xx, refuses 403 and 409", () => {
    expect(failureOutcome("ticket.status", undefined, null).outcome).toBe("retry");
    expect(failureOutcome("ticket.photo", 503, null).outcome).toBe("retry");
    expect(failureOutcome("ticket.status", 403, null)).toEqual({ outcome: "not_applied", reason: NO_LONGER_ON_TICKET });
    expect(failureOutcome("ticket.photo", 409, "This ticket already has 20 After photos.")).toEqual({
      outcome: "not_applied",
      reason: "Not applied: This ticket already has 20 After photos.",
    });
  });

  it("retries after 5 s, 30 s, 2 min, then every 10 min (AC-9)", () => {
    expect([1, 2, 3, 4, 9].map(retryDelayMs)).toEqual([5_000, 30_000, 120_000, 600_000, 600_000]);
  });

  it("counts waiting photos toward a move's photo rule (AC-2)", () => {
    expect(waitingPhotosByGroup([photo("t1"), photo("t1"), tick("t1")])).toEqual({ BEFORE: 0, AFTER: 2 });
  });
});

describe("replay pass (AC-4, AC-5)", () => {
  it("sends one ticket's changes in the order they were made, with a fresh updatedAt", async () => {
    const rows = [startWork("t1"), tick("t1"), photo("t1")];
    const { store, log } = fakeStore(rows);
    const api = fakeApi();
    const result = await replayPass(OWNER, store, api, NOW);
    expect(api.calls).toEqual(["move IN_PROGRESS 2026-12-02T05:00:00.000Z", "tick", "photo file:///p.jpg"]);
    expect(log.filter((line) => line.startsWith("sent"))).toEqual(["sent ticket.status", "sent ticket.step", "sent ticket.photo"]);
    // A fake tick answers nothing: the row's own time stands in
    expect(log[1]).toMatch(/^cached t1 s1 2026-12-02T00:00:\d\d\.000Z$/);
    expect(result).toEqual({ sent: 3, notApplied: 0, waiting: 0 });
  });

  it("writes a sent tick into the cache before its row goes, with the server's time (the tick never undoes itself)", async () => {
    const ticked = tick("t1");
    const untick = row({ kind: "ticket.step", target_id: "t1", payload: JSON.stringify({ issueId: "i1", stepId: "s2", checked: false }) });
    const rows = [ticked, untick];
    const { store, log } = fakeStore(rows);
    const api = fakeApi({ tick: async (_id, step) => ({ checkedAt: step.checked ? "2026-12-02T05:59:58.000Z" : null }) });
    await replayPass(OWNER, store, api, NOW);
    expect(log).toEqual(["cached t1 s1 2026-12-02T05:59:58.000Z", "sent ticket.step", "cached t1 s2 unticked", "sent ticket.step"]);
  });

  it("counts a move someone else already made as done", async () => {
    const { store } = fakeStore([startWork("t1")]);
    const api = fakeApi({ readTicket: async () => detail("IN_PROGRESS") });
    expect(await replayPass(OWNER, store, api, NOW)).toEqual({ sent: 1, notApplied: 0, waiting: 0 });
    expect(api.calls).toEqual([]);
  });

  it("marks a move Not applied when the ticket moved on, and later moves of that ticket too", async () => {
    const first = startWork("t1");
    const later = row({ kind: "ticket.status", target_id: "t1", payload: JSON.stringify({ status: "FOR_VERIFICATION" }), base_status: "IN_PROGRESS" });
    const rows = [first, later];
    const { store } = fakeStore(rows);
    const api = fakeApi({ readTicket: async () => detail("CANCELLED") });
    expect(await replayPass(OWNER, store, api, NOW)).toEqual({ sent: 0, notApplied: 2, waiting: 0 });
    expect(rows[1].last_error).toBe(LATER_MOVE_REASON);
  });

  it("keeps a ticket waiting on a 503 without holding back another ticket", async () => {
    const rows = [photo("t1"), tick("t1"), tick("t2")];
    const { store } = fakeStore(rows);
    const api = fakeApi({
      uploadPhoto: async () => {
        throw Object.assign(new Error("Service Unavailable"), { status: 503 });
      },
    });
    const result = await replayPass(OWNER, store, api, NOW);
    expect(result).toEqual({ sent: 1, notApplied: 0, waiting: 2 });
    expect(api.calls).toEqual(["tick"]);
    expect(rows[0]).toMatchObject({ state: "waiting", attempts: 1, next_try_at: "2026-12-02T06:00:05.000Z" });
    expect(rows[1].state).toBe("waiting");
  });

  it("sends the same photo file again after the wait, once", async () => {
    const rows = [photo("t1")];
    const { store } = fakeStore(rows);
    let tries = 0;
    const files: string[] = [];
    const api = fakeApi({
      uploadPhoto: async (_id, file) => {
        tries += 1;
        files.push(file);
        if (tries <= 2) throw Object.assign(new Error("down"), { status: 503 });
      },
    });
    await replayPass(OWNER, store, api, NOW);
    await replayPass(OWNER, store, api, new Date(NOW.getTime() + 5_000));
    await replayPass(OWNER, store, api, new Date(NOW.getTime() + 60_000));
    expect(rows).toHaveLength(0);
    expect(files).toEqual(["file:///p.jpg", "file:///p.jpg", "file:///p.jpg"]);
  });

  it("never sends another person's rows", async () => {
    const { store } = fakeStore([{ ...tick("t1"), owner_user_id: "someone-else" }]);
    const api = fakeApi();
    expect(await replayPass(OWNER, store, api, NOW)).toEqual({ sent: 0, notApplied: 0, waiting: 0 });
  });
});

describe("detail prefetch (child 0001, AC-1)", () => {
  it("runs at most 4 at a time and keeps going past a failure", async () => {
    let active = 0;
    let peak = 0;
    const result = await runLimited(Array.from({ length: 10 }, (_, i) => i), 4, async (i) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active -= 1;
      if (i === 3) throw new Error("one ticket failed");
    });
    expect(peak).toBe(4);
    expect(result).toEqual({ done: 9, failed: 1 });
  });
});

describe("waiting changes on top of the cached ticket (child 0001, AC-2, AC-3)", () => {
  const cached = {
    status: "ASSIGNED",
    workStartedAt: null,
    issues: [{ id: "i1", steps: [{ id: "s1", checkedAt: null }] }],
  } as unknown as TicketDetail;

  it("shows a queued Start work, its work start and a queued tick", () => {
    const rows = [startWork("t1"), tick("t1")];
    const shown = applyWaiting(cached, rows);
    expect(shown.status).toBe("IN_PROGRESS");
    expect(shown.workStartedAt).toBe(rows[0].created_at);
    expect(shown.issues[0].steps[0].checkedAt).toBe(rows[1].created_at);
    expect(waitingMove(rows)).toBe("IN_PROGRESS");
  });

  it("draws nothing for Not applied rows", () => {
    const rows = [{ ...startWork("t1"), state: "not_applied" as const }];
    expect(applyWaiting(cached, rows).status).toBe("ASSIGNED");
    expect(waitingMove(rows)).toBeNull();
  });

  it("lets a waiting After photo unblock Send for verification", () => {
    expect(effectiveBlock({ blockedBy: "afterPhoto" }, [photo("t1")])).toBeNull();
    expect(effectiveBlock({ blockedBy: "beforePhoto" }, [photo("t1")])).toBe("beforePhoto");
  });

  it("counts waiting changes in words", () => {
    expect(waitingLabel(0)).toBeNull();
    expect(waitingLabel(1)).toBe("1 waiting to send");
    expect(waitingLabel(3)).toBe("3 waiting to send");
  });
});

describe("a change made while the queue is sending", () => {
  it("sends neither a cancelled row nor the old group of a regrouped photo", async () => {
    const rows = [photo("t1"), photo("t1"), photo("t1")];
    const [, cancelled, regrouped] = rows;
    const { store } = fakeStore(rows);
    store.markSending = async (id) => rows.find((r) => r.id === id) ?? null;
    const groups: string[] = [];
    const api = fakeApi({
      uploadPhoto: async (_id, _file, sent) => {
        // During the first upload the person cancels the second and moves the third
        if (groups.length === 0) {
          rows.splice(rows.indexOf(cancelled!), 1);
          rows[rows.indexOf(regrouped!)] = { ...regrouped!, payload: JSON.stringify({ group: "BEFORE", takenAt: "2026-12-02T01:00:00.000Z" }) };
        }
        groups.push(sent.group);
      },
    });
    await replayPass(OWNER, store, api, NOW);
    expect(groups).toEqual(["AFTER", "BEFORE"]);
  });
});

describe("answers that must not undo a sent change", () => {
  const stale = () => Object.assign(new Error("Conflict"), { status: 409 });

  it("does not send a transfer request again when only the read after it fails", async () => {
    const rows = [row({ kind: "transfer.request", target_id: "t1", payload: "{}" })];
    const { store } = fakeStore(rows);
    let sends = 0;
    const api = fakeApi({
      requestTransfer: async () => {
        sends += 1;
      },
      readTicket: async () => {
        throw new Error("Network Error");
      },
    });
    expect(await replayPass(OWNER, store, api, NOW)).toEqual({ sent: 1, notApplied: 0, waiting: 0 });
    expect(sends).toBe(1);
  });

  it("tries a move once more when someone saved the ticket between the read and the send", async () => {
    const { store } = fakeStore([startWork("t1")]);
    const reads = ["05:00", "05:01", "05:01"];
    const sent: unknown[] = [];
    const api = fakeApi({
      readTicket: async () => ({ ...detail("ASSIGNED"), updatedAt: reads.shift()! }),
      move: async (_id, body) => {
        sent.push(body.lastUpdatedAt);
        if (sent.length === 1) throw stale();
        return detail("IN_PROGRESS");
      },
    });
    expect(await replayPass(OWNER, store, api, NOW)).toEqual({ sent: 1, notApplied: 0, waiting: 0 });
    expect(sent).toEqual(["05:00", "05:01"]);
  });

  it("keeps a refusal that no edit explains", async () => {
    const { store } = fakeStore([startWork("t1")]);
    let sends = 0;
    const api = fakeApi({
      move: async () => {
        sends += 1;
        throw stale();
      },
    });
    expect(await replayPass(OWNER, store, api, NOW)).toEqual({ sent: 0, notApplied: 1, waiting: 0 });
    expect(sends).toBe(1);
  });
});

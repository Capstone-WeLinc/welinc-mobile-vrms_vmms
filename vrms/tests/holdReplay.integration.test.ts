// VRMS spec 0049, AC-22: the three hold kinds replay in order with the phone's time.
import { replayPass, type OutboxStore, type ReplayApi } from "../sync/replay";
import {
  ALREADY_HELD_REASON,
  LATER_MOVE_REASON,
  failureOutcome,
  holdDecision,
  moveOf,
  type OutboxRow,
} from "../sync/replayRules";
import { refusedTitle } from "../logic/refused";
import { applyWaiting, waitingMove } from "../sync/overlay";
import type { TicketDetail } from "../types";

const OWNER = "u1";
let seq = 0;

function row(over: Partial<OutboxRow> & Pick<OutboxRow, "kind" | "payload">): OutboxRow {
  seq += 1;
  return {
    id: `row-${seq}`,
    system: "vrms",
    owner_user_id: OWNER,
    target_id: "t1",
    base_status: null,
    file_path: null,
    state: "waiting",
    attempts: 0,
    next_try_at: "2026-12-10T00:00:00.000Z",
    last_error: null,
    created_at: `2026-12-10T00:00:${String(seq).padStart(2, "0")}.000Z`,
    updated_at: "2026-12-10T00:00:00.000Z",
    ...over,
  };
}

const START = {
  reasonId: "r-parts",
  expectedAt: "2026-12-12T00:00:00.000Z",
  parts: [{ name: "Brake pads", quantity: 2 }],
  clockAt: "2026-12-10T01:00:00.000Z",
};
const RESUME = { clockEntryId: "e-1", clockAt: "2026-12-11T02:00:00.000Z", clockSource: "PHONE" };
const DATE = { expectedAt: "2026-12-14T00:00:00.000Z", reason: "Supplier is late", clockAt: "2026-12-11T00:00:00.000Z" };

const holdStart = () => row({ kind: "hold.start", payload: JSON.stringify(START) });
const holdResume = () => row({ kind: "hold.resume", payload: JSON.stringify(RESUME) });
const holdDate = () => row({ kind: "hold.date", payload: JSON.stringify(DATE) });

function detail(status: string, expectedAt?: string): TicketDetail {
  return {
    id: "t1",
    status,
    updatedAt: `2026-12-10T05:00:00.000Z`,
    hold: expectedAt ? { expectedAt } : null,
  } as unknown as TicketDetail;
}

function fakeStore(rows: OutboxRow[]) {
  const store: OutboxStore = {
    dueTickets: async (owner, now) => [...new Set(rows.filter((r) => r.state === "waiting" && r.next_try_at <= now).map((r) => r.target_id))],
    waitingRows: async () => rows.filter((r) => r.state === "waiting").sort((a, b) => a.created_at.localeCompare(b.created_at)),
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
    saveDetail: async () => undefined,
    applyStep: async () => undefined,
  };
  return store;
}

/** A server that follows the hold routes: status moves with each send. */
function fakeApi(start: TicketDetail, over: Partial<ReplayApi> = {}): ReplayApi & { calls: string[] } {
  const calls: string[] = [];
  let current = start;
  return {
    calls,
    readTicket: async () => current,
    move: async () => current,
    tick: async () => undefined,
    uploadPhoto: async () => undefined,
    saveChecklist: async () => current,
    movePhoto: async () => undefined,
    removePhoto: async () => undefined,
    requestTransfer: async () => undefined,
    withdrawTransfer: async () => undefined,
    suggest: async () => undefined,
    startTime: async (_id, body) => {
      calls.push(`time.start ${body.entryId} ${body.at}`);
      return { entry: { id: body.entryId, startedAt: body.at } } as never;
    },
    startHold: async (_id, body) => {
      calls.push(`start ${body.clockAt} ${body.lastUpdatedAt}`);
      current = detail("ON_HOLD", body.expectedAt);
      return current;
    },
    resumeHold: async (_id, body) => {
      calls.push(`resume ${body.clockEntryId} ${body.clockAt} ${body.clockSource}`);
      current = detail("IN_PROGRESS");
      return current;
    },
    changeHoldDate: async (_id, body) => {
      calls.push(`date ${body.expectedAt} ${body.reason}`);
      current = detail("ON_HOLD", body.expectedAt);
      return current;
    },
    ...over,
  };
}

const NOW = new Date("2026-12-11T06:00:00.000Z");

describe("hold rows read as moves", () => {
  it("a start moves to On hold at its time, a resume to In progress with the clock start, a date change is no move", () => {
    expect(moveOf(holdStart())).toEqual({ status: "ON_HOLD", clockAt: START.clockAt });
    expect(moveOf(holdResume())).toEqual({ status: "IN_PROGRESS", ...RESUME });
    expect(moveOf(holdDate())).toBeNull();
    expect(moveOf(row({ kind: "ticket.step", payload: "{}" }))).toBeNull();
  });

  it("Not applied rows say what they were", () => {
    expect(refusedTitle(holdStart(), { issues: [] })).toBe("Put on hold");
    expect(refusedTitle(holdResume(), { issues: [] })).toBe("Resume");
  });
});

describe("holdDecision", () => {
  it("a start sends from In progress; its own hold already there is done; another hold refuses", () => {
    expect(holdDecision("hold.start", START, detail("IN_PROGRESS"))).toEqual({ action: "send" });
    expect(holdDecision("hold.start", START, detail("ON_HOLD", "2026-12-12T00:00:00Z"))).toEqual({ action: "done" });
    expect(holdDecision("hold.start", START, detail("ON_HOLD", "2026-12-13T00:00:00Z"))).toEqual({ action: "not_applied", reason: ALREADY_HELD_REASON });
    expect(holdDecision("hold.start", START, detail("CANCELLED")).action).toBe("not_applied");
  });

  it("a resume sends from On hold and counts In progress as done", () => {
    expect(holdDecision("hold.resume", {}, detail("ON_HOLD", START.expectedAt))).toEqual({ action: "send" });
    expect(holdDecision("hold.resume", {}, detail("IN_PROGRESS"))).toEqual({ action: "done" });
    expect(holdDecision("hold.resume", {}, detail("OUTSOURCED")).action).toBe("not_applied");
  });

  it("a date change sends only while held, and is done when the date already reads it", () => {
    expect(holdDecision("hold.date", DATE, detail("ON_HOLD", START.expectedAt))).toEqual({ action: "send" });
    expect(holdDecision("hold.date", DATE, detail("ON_HOLD", DATE.expectedAt))).toEqual({ action: "done" });
    expect(holdDecision("hold.date", DATE, detail("IN_PROGRESS")).action).toBe("not_applied");
  });

  it("the hold codes read in the phone's words; no answer waits", () => {
    expect(failureOutcome("hold.start", 409, "x", "HOLD_OPEN")).toEqual({ outcome: "not_applied", reason: "Not applied: this ticket is already on hold" });
    expect(failureOutcome("hold.resume", 409, "x", "NO_MECHANIC")).toEqual({ outcome: "not_applied", reason: "Not applied: assign a mechanic first" });
    expect(failureOutcome("hold.date", 409, "x", "NO_OPEN_HOLD")).toEqual({ outcome: "not_applied", reason: "Not applied: this ticket is no longer on hold" });
    expect(failureOutcome("hold.start", 400, "Pick a date within 60 days.", "VALIDATION_FAILED")).toEqual({ outcome: "not_applied", reason: "Pick a date within 60 days." });
    expect(failureOutcome("hold.resume", 403, null)).toEqual({ outcome: "not_applied", reason: "You're no longer on this ticket" });
    expect(failureOutcome("hold.start", undefined, null).outcome).toBe("retry");
  });
});

describe("replay of a hold made offline", () => {
  it("start, date change and resume go in order with the phone's times and a fresh updatedAt each", async () => {
    const rows = [holdStart(), holdDate(), holdResume()];
    const api = fakeApi(detail("IN_PROGRESS"));
    const result = await replayPass(OWNER, fakeStore(rows), api, NOW);
    expect(result).toEqual({ sent: 3, notApplied: 0, waiting: 0 });
    expect(api.calls).toEqual([
      `start ${START.clockAt} 2026-12-10T05:00:00.000Z`,
      `date ${DATE.expectedAt} ${DATE.reason}`,
      `resume e-1 ${RESUME.clockAt} PHONE`,
    ]);
  });

  it("a refused start refuses the resume after it, with its clock", async () => {
    const rows = [holdStart(), holdResume()];
    const api = fakeApi(detail("FOR_VERIFICATION"));
    const result = await replayPass(OWNER, fakeStore(rows), api, NOW);
    expect(result.notApplied).toBe(2);
    expect(rows[1]!.last_error).toBe(LATER_MOVE_REASON);
    expect(api.calls).toEqual([]);
  });

  it("a refused date change leaves the resume to send", async () => {
    const rows = [holdDate(), holdResume()];
    const api = fakeApi(detail("ON_HOLD", START.expectedAt), {
      changeHoldDate: async () => {
        throw { status: 400, serverMessage: "Pick a date within 60 days.", code: "VALIDATION_FAILED" };
      },
    });
    const result = await replayPass(OWNER, fakeStore(rows), api, NOW);
    expect(result).toEqual({ sent: 1, notApplied: 1, waiting: 0 });
    expect(api.calls).toEqual([`resume e-1 ${RESUME.clockAt} PHONE`]);
  });

  it("a resume already done on the web still starts the phone's clock", async () => {
    const rows = [holdResume()];
    const api = fakeApi(detail("IN_PROGRESS"));
    await replayPass(OWNER, fakeStore(rows), api, NOW);
    expect(api.calls).toEqual([`time.start e-1 ${RESUME.clockAt}`]);
    expect(rows).toHaveLength(0);
  });

  it("no answer waits and keeps the order", async () => {
    const rows = [holdStart(), holdResume()];
    const api = fakeApi(detail("IN_PROGRESS"), {
      startHold: async () => {
        throw { status: undefined };
      },
    });
    const result = await replayPass(OWNER, fakeStore(rows), api, NOW);
    expect(result).toEqual({ sent: 0, notApplied: 0, waiting: 2 });
    expect(rows.every((r) => r.state === "waiting")).toBe(true);
  });
});

describe("a hold queued offline shows at once (AC-22)", () => {
  const base = { ...detail("IN_PROGRESS"), workStartedAt: "2026-12-09T00:00:00.000Z" } as TicketDetail;
  const shownStart = () =>
    row({ kind: "hold.start", payload: JSON.stringify({ ...START, shown: { reasonName: "Waiting for parts", reasonCode: "parts" } }) });

  it("a start shows On hold with its card, pending, and blocks the next move", () => {
    const rows = [shownStart()];
    const shown = applyWaiting(base, rows);
    expect(shown.status).toBe("ON_HOLD");
    expect(shown.hold).toMatchObject({ reasonName: "Waiting for parts", reasonCode: "parts", decision: "PENDING", expectedAt: START.expectedAt, startedAt: START.clockAt });
    expect(waitingMove(rows)).toBe("ON_HOLD");
  });

  it("a date change moves the back date; a resume clears the card", () => {
    const shown = applyWaiting(base, [shownStart(), holdDate()]);
    expect(shown.hold?.expectedAt).toBe(DATE.expectedAt);
    const resumed = applyWaiting(base, [shownStart(), holdResume()]);
    expect(resumed.status).toBe("IN_PROGRESS");
    expect(resumed.hold).toBeNull();
  });

  it("what the form showed never goes to the server", async () => {
    const rows = [shownStart()];
    let sent: Record<string, unknown> = {};
    const api = fakeApi(detail("IN_PROGRESS"), {
      startHold: async (_id, body) => {
        sent = body as unknown as Record<string, unknown>;
        return detail("ON_HOLD", START.expectedAt);
      },
    });
    await replayPass(OWNER, fakeStore(rows), api, NOW);
    expect(sent).not.toHaveProperty("shown");
    expect(sent).toMatchObject({ reasonId: "r-parts", lastUpdatedAt: "2026-12-10T05:00:00.000Z" });
  });
});

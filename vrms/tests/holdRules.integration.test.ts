// VRMS spec 0049 on the phone (AC-22, AC-23): the hold rules shared with the web.
import {
  canPutOnHold,
  expectedAtError,
  holdCardText,
  holdDecisionFailure,
  holdsFromOnHoldView,
  holdToDecideOf,
  toCheckRowText,
  holdNoteError,
  holdReasonError,
  holdRowText,
  holdStartBody,
  partRowError,
  reasonCode,
  toCheckHoldText,
} from "../logic/hold";
import { chiefActions } from "../logic/chiefActions";
import { dueChip, duePill } from "../logic/myTickets";
import { menuItems } from "../logic/ticketRules";
import type { HoldDetail, TicketDetail, VrmsPermissions } from "../types";

const NOW = new Date(2026, 11, 10, 9, 40);
const perms = (keys: string[]) => ({ keys } as unknown as VrmsPermissions);

describe("reason codes (AC-1)", () => {
  it("reads code, and the built in names when the server sends none", () => {
    expect(reasonCode({ id: "1", name: "Renamed", code: "parts" })).toBe("parts");
    expect(reasonCode({ id: "1", name: "Waiting for parts" })).toBe("parts");
    expect(reasonCode({ id: "1", name: "Other" })).toBe("other");
    expect(reasonCode({ id: "1", name: "Supplier strike" })).toBeNull();
    expect(reasonCode({ id: "1", name: "Waiting for parts", code: null })).toBe("parts");
  });
});

describe("the form's rules (AC-5)", () => {
  it("the date is after now and within 60 days", () => {
    expect(expectedAtError(null, NOW)).toBe("Pick when work can go on.");
    expect(expectedAtError(new Date(NOW.getTime() - 1), NOW)).toBe("Pick a time after now.");
    expect(expectedAtError(new Date(NOW.getTime() + 61 * 86_400_000), NOW)).toBe("Pick a date within 60 days.");
    expect(expectedAtError(new Date(NOW.getTime() + 86_400_000), NOW)).toBeNull();
  });

  it("parts rows, the Other note and the 5 to 500 reason", () => {
    expect(partRowError({ key: "a", name: " ", quantity: "1", supplier: "" })).toBe("Name the part.");
    expect(partRowError({ key: "a", name: "Pads", quantity: "1000", supplier: "" })).toBe("Quantity 1 to 999.");
    expect(partRowError({ key: "a", name: "Pads", quantity: "2", supplier: "" })).toBeNull();
    expect(holdNoteError("other", " ")).toBe("Say why, for Other.");
    expect(holdNoteError("parts", "")).toBeNull();
    expect(holdReasonError("late")).toBe("At least 5 characters.");
    expect(holdReasonError("Supplier is late")).toBeNull();
  });

  it("the body lists parts only for a parts hold and carries the tap time", () => {
    const parts = [{ key: "a", name: " Pads ", quantity: "2", supplier: " " }];
    const body = holdStartBody({ reasonId: "r", code: "parts", note: "", expectedAt: new Date("2026-12-12T00:00:00Z"), parts, at: new Date("2026-12-10T01:00:00Z") });
    expect(body).toEqual({ reasonId: "r", expectedAt: "2026-12-12T00:00:00.000Z", parts: [{ name: "Pads", quantity: 2 }], clockAt: "2026-12-10T01:00:00.000Z" });
    expect(holdStartBody({ reasonId: "r", code: "tool", note: " x ", expectedAt: NOW, parts, at: NOW }).parts).toEqual([]);
  });
});

describe("who may put it on hold", () => {
  const ticket = { status: "IN_PROGRESS", hold: null, can: { work: true }, mechanics: [{ id: "me", name: "Me" }] } as unknown as TicketDetail;
  it("the assigned mechanic with ticket.work, or an approver; never a held ticket", () => {
    expect(canPutOnHold(ticket, "me", perms([]))).toBe(true);
    expect(canPutOnHold(ticket, "other", perms([]))).toBe(false);
    expect(canPutOnHold(ticket, "other", perms(["ticket.hold.approve"]))).toBe(true);
    expect(canPutOnHold({ ...ticket, status: "ON_HOLD" }, "me", perms([]))).toBe(false);
  });
});

describe("the words", () => {
  const hold: HoldDetail = {
    id: "h",
    reasonCode: "parts",
    reasonName: "Waiting for parts",
    note: null,
    expectedAt: new Date(2026, 11, 12, 8, 0).toISOString(),
    decision: "PENDING",
    requestedByName: "Ana",
    startedAt: new Date(2026, 11, 8, 9, 40).toISOString(),
    late: false,
    parts: [],
    canConfirm: false,
    canResume: true,
    canChangeDate: true,
  };

  it("My tickets says when it comes back, or that the parts are late", () => {
    expect(holdRowText({ status: "ON_HOLD", hold }, NOW)).toMatch(/^On hold · back /);
    expect(holdRowText({ status: "ON_HOLD", hold: { ...hold, late: true } }, NOW)).toBe("Parts late");
    const short = { reasonName: "Waiting for approval", startedAt: hold.startedAt, expectedAt: new Date(2026, 11, 9).toISOString(), decision: "CONFIRMED", late: false };
    expect(holdRowText({ status: "ON_HOLD", hold: short }, NOW)).toBe("Hold past its date");
    expect(holdRowText({ status: "IN_PROGRESS", hold: null }, NOW)).toBeNull();
  });

  it("the card", () => {
    const text = holdCardText(hold, NOW);
    expect(text.title).toBe("On hold, waiting for parts");
    expect(text.since).toBe("Since Tue 09:40 (2 d)");
    expect(text.pending).toBe("Waiting for the Chief to confirm");
    expect(text.late).toBeNull();
  });

  it("To check", () => {
    expect(toCheckHoldText("NBT 6340", "Ana", "Waiting for parts")).toBe("Hold on NBT 6340 from Ana, waiting for parts");
  });
});

describe("the ticket's menu and dates while held (AC-12, AC-14, AC-22)", () => {
  const base = { status: "IN_PROGRESS", can: { work: true }, canRequestTransfer: true } as unknown as TicketDetail;

  it("Put on hold sits next to Ask for a transfer; Change date while held", () => {
    expect(menuItems(base, 0, perms([]), { canHold: true }).slice(0, 2)).toEqual(["transfer", "hold"]);
    expect(menuItems({ ...base, status: "ON_HOLD", canRequestTransfer: false }, 0, perms([]), { canChangeDate: true })).toContain("holdDate");
  });

  it("Move due date hides on a held ticket", () => {
    const chief = perms(["ticket.due_date.edit", "ticket.assign"]);
    expect(chiefActions({ status: "IN_PROGRESS", can: undefined } as never, chief).moveDue).toBe(true);
    expect(chiefActions({ status: "ON_HOLD", can: undefined } as never, chief).moveDue).toBe(false);
  });

  it("a held ticket is never late by its paused due date", () => {
    const held = { status: "ON_HOLD", dueAt: "2026-12-01T00:00:00Z", dueSoonAt: null };
    expect(duePill(held, NOW)).toBeNull();
    expect(dueChip(held, NOW)).toEqual({ tone: "plain", text: "Due paused" });
  });
});

describe("the chief's holds to decide (AC-23)", () => {
  const row = (id: string, decision: string, startedAt: string) =>
    ({ id, status: "ON_HOLD", vehiclePlate: `P ${id}`, hold: { reasonName: "Waiting for parts", startedAt, expectedAt: "2026-12-12T00:00:00Z", decision, late: false } }) as never;

  it("the fallback keeps undecided open holds, oldest first, with no hold id yet", () => {
    const items = holdsFromOnHoldView([row("b", "PENDING", "2026-12-09T00:00:00Z"), row("c", "CONFIRMED", "2026-12-01T00:00:00Z"), row("a", "PENDING", "2026-12-08T00:00:00Z")]);
    expect(items.map((one) => one.ticketId)).toEqual(["a", "b"]);
    expect(items[0]).toMatchObject({ holdId: null, requestedByName: null, endedAt: null, plate: "P a" });
    expect(toCheckRowText(items[0]!)).toBe("Hold on P a from the mechanic, waiting for parts");
  });

  it("the sheet decides the open undecided hold, else the ended one", () => {
    const open = { status: "ON_HOLD", hold: { id: "h1", decision: "PENDING", canConfirm: true, requestedByName: "Ana" }, holdToDecide: null } as never;
    expect(holdToDecideOf(open)).toEqual({ id: "h1", requestedByName: "Ana", ended: false });
    const ended = { status: "IN_PROGRESS", hold: null, holdToDecide: { id: "h0", requestedByName: "Ben" } } as never;
    expect(holdToDecideOf(ended)).toEqual({ id: "h0", requestedByName: "Ben", ended: true });
    expect(holdToDecideOf({ status: "IN_PROGRESS", hold: null, holdToDecide: null } as never)).toBeNull();
  });

  it("refusals in the chief's words", () => {
    expect(holdDecisionFailure(409, "HOLD_DECIDED", null)).toEqual({ kind: "refresh", message: "Someone already decided this hold" });
    expect(holdDecisionFailure(403, "OWN_HOLD", null).message).toBe("You can’t decide your own hold");
    expect(holdDecisionFailure(null, null, null).message).toBe("Decisions need a connection");
    expect(holdDecisionFailure(400, "VALIDATION_FAILED", "At least 5 characters.").message).toBe("At least 5 characters.");
  });
});

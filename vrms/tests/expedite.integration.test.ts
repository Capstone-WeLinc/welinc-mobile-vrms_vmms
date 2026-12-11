import { acceptExpediteBody, canRespondToExpedite, declineReasonError, expediteFailure, expediteLine, expediteTitle, stepUpPriority } from "../logic/expedite";
import type { VrmsPermissions } from "../types";

const keys = (...list: string[]): VrmsPermissions => ({ keys: list, version: 1, modules: {}, inRoster: true });

test("only integration.respond answers BMS, as the web", () => {
  expect(canRespondToExpedite(keys("integration.respond"))).toBe(true);
  expect(canRespondToExpedite(keys("ticket.assign", "ticket.view_all"))).toBe(false);
  expect(canRespondToExpedite(null)).toBe(false);
});

test("Accept starts one step up, Critical stays Critical, an unknown one is Medium", () => {
  expect(["LOW", "MEDIUM", "HIGH", "CRITICAL", "WHAT"].map(stepUpPriority)).toEqual(["MEDIUM", "HIGH", "CRITICAL", "CRITICAL", "MEDIUM"]);
});

test("the accept body carries the priority and the ticket as loaded, never a due date", () => {
  expect(acceptExpediteBody("HIGH", { updatedAt: "2026-12-04T01:00:00.000Z" })).toEqual({ priority: "HIGH", updatedAt: "2026-12-04T01:00:00.000Z" });
});

test("a decline needs 5 to 500 characters", () => {
  expect(declineReasonError(" no  ")).toMatch(/at least 5/);
  expect(declineReasonError("No mechanic free")).toBeNull();
  expect(declineReasonError("x".repeat(501))).toMatch(/500/);
});

test("the card names the Job Order and the day BMS needs it, never an ISO date", () => {
  expect(expediteTitle(1)).toBe("BMS asks to speed up this repair");
  expect(expediteTitle(2)).toBe("BMS asks to speed up this repair for 2 Job Orders");
  expect(expediteLine({ jobOrderNumber: "JO-1", neededBy: "2026-12-01" })).toBe("JO-1, needed by Dec 1");
  expect(expediteLine({ jobOrderNumber: "JO-1", neededBy: null })).toBe("JO-1");
});

test("an answer someone already gave, or a changed ticket, reloads", () => {
  expect(expediteFailure(409, "EXPEDITE_ALREADY_DECIDED", null, "JO-1")).toEqual({ kind: "refresh", message: "JO-1 was already answered" });
  expect(expediteFailure(409, null, null, "JO-1").kind).toBe("refresh");
  expect(expediteFailure(null, null, null, "JO-1")).toEqual({ kind: "show", message: "Decisions need a connection" });
  expect(expediteFailure(400, null, "Too short", "JO-1")).toEqual({ kind: "show", message: "Too short" });
});

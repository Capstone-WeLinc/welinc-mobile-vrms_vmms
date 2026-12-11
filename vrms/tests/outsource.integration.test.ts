import { overAuthorizedText, returnReasonError, shopDaysText, shopDecisionFailure, shopDecisions } from "../logic/outsource";

const job = { state: "AWAITING_APPROVAL", canApprove: true, closedByUserId: "closer" };

test("Approve and Return follow the job's canApprove; the closer can return but never approve", () => {
  expect(shopDecisions(job, "chief")).toEqual({ approve: true, ret: true, closedByMe: false });
  expect(shopDecisions(job, "closer")).toEqual({ approve: false, ret: true, closedByMe: true });
  expect(shopDecisions({ ...job, canApprove: false }, "chief")).toEqual({ approve: false, ret: false, closedByMe: false });
  expect(shopDecisions({ ...job, state: "AT_SHOP" }, "chief").approve).toBe(false);
  expect(shopDecisions(null, "chief").approve).toBe(false);
});

test("the cost against the authorized amount, in pesos", () => {
  expect(overAuthorizedText(11500, 10000)).toBe("₱1,500.00 over the authorized amount (15%)");
  expect(overAuthorizedText(9000, 10000)).toBe("₱1,000.00 under the authorized amount");
  expect(overAuthorizedText(10000, 10000)).toBe("Exactly the authorized amount");
  expect(overAuthorizedText(10000, null)).toBeNull();
});

test("days at the shop against the promise", () => {
  expect(shopDaysText({ sentAt: "2026-12-01T08:00:00Z", expectedAt: "2026-12-04T08:00:00Z", returnedAt: "2026-12-05T08:00:00Z" })).toBe("4 days at the shop, 3 promised");
  expect(shopDaysText({ sentAt: "2026-12-01T08:00:00Z", expectedAt: "2026-12-02T08:00:00Z", returnedAt: null })).toBeNull();
});

test("a return needs at least 5 characters", () => {
  expect(returnReasonError("bad")).toMatch(/at least 5/);
  expect(returnReasonError("Receipt is missing")).toBeNull();
});

test("a decision someone made first reloads", () => {
  expect(shopDecisionFailure(409, "ALREADY_DECIDED", null)).toEqual({ kind: "refresh", message: "Someone already decided this" });
  expect(shopDecisionFailure(409, null, null).kind).toBe("refresh");
  expect(shopDecisionFailure(null, null, null).message).toBe("Decisions need a connection");
});

// VRMS spec 0035, AC-9, AC-10 and AC-14: the resolutions sheet, checklist ticks and History's offline search.
import { matchesSearch } from "../logic/cacheRules";
import {
  blockedReason,
  buildResolutions,
  canTickSteps,
  initialDrafts,
  parseHours,
  serverErrorsByIssue,
  validateDrafts,
  withStep,
} from "../logic/resolutions";
import type { TicketIssue } from "../types";

function issue(overrides: Partial<TicketIssue> = {}): TicketIssue {
  return {
    id: "i1",
    description: "Brakes squeal when stopping",
    categoryName: null,
    knowledgeEntry: null,
    steps: [],
    resolutionNote: null,
    hoursSpent: null,
    followedKnownFix: null,
    resolvedAt: null,
    ...overrides,
  };
}

describe("hours spent", () => {
  test("blank is no hours", () => expect(parseHours("  ")).toBeNull());
  test("quarter steps from 0.25 to 200 pass", () => {
    expect(parseHours("0.25")).toBe(0.25);
    expect(parseHours("1,5")).toBe(1.5);
    expect(parseHours("200")).toBe(200);
  });
  test("anything else is invalid", () => {
    expect(parseHours("0")).toBe("invalid");
    expect(parseHours("1.1")).toBe("invalid");
    expect(parseHours("200.25")).toBe("invalid");
    expect(parseHours("two")).toBe("invalid");
    expect(parseHours("-1")).toBe("invalid");
  });
});

describe("the resolutions sheet", () => {
  const unlinked = issue();
  const linked = issue({ id: "i2", description: "Oil leak", knowledgeEntry: { id: "k1" } });

  test("an unlinked issue needs 5 to 500 characters; a linked one may be blank", () => {
    const drafts = {
      i1: { note: "ok", hours: "", followed: true },
      i2: { note: "", hours: "", followed: true },
    };
    expect(validateDrafts([unlinked, linked], drafts)).toEqual({
      i1: { note: "Add what fixed it (at least 5 characters)." },
    });
  });

  test("a note over 500 characters and bad hours are caught under their fields", () => {
    const drafts = { i2: { note: "x".repeat(501), hours: "1.3", followed: true } };
    expect(validateDrafts([linked], drafts)).toEqual({
      i2: { note: "Keep it to 500 characters.", hours: "Hours go in steps of 0.25, from 0.25 to 200." },
    });
  });

  test("the body has one entry per issue; the switch only for a linked issue", () => {
    const drafts = {
      i1: { note: "  Replaced pads  ", hours: "1.5", followed: true },
      i2: { note: "", hours: "", followed: false },
    };
    expect(buildResolutions([unlinked, linked], drafts)).toEqual([
      { issueId: "i1", resolutionNote: "Replaced pads", hoursSpent: 1.5 },
      { issueId: "i2", followedKnownFix: false },
    ]);
  });

  test("a ticket sent back starts from what was sent before", () => {
    const sent = issue({ resolutionNote: "Bled the lines", hoursSpent: 2, followedKnownFix: false });
    expect(initialDrafts([sent])).toEqual({ i1: { note: "Bled the lines", hours: "2", followed: false } });
  });

  test("a server 400 lands under the issues it names, else nowhere", () => {
    const message = "Add what fixed it (5 to 500 characters) for: Brakes squeal when stopping";
    expect(serverErrorsByIssue(message, [unlinked, linked])).toEqual({ i1: { note: message } });
    expect(serverErrorsByIssue("Something else", [unlinked])).toBeNull();
  });

  test("a long description matches the server's shortened form", () => {
    const long = issue({ description: "A".repeat(80) });
    const message = `Add what fixed each issue. Missing: ${"A".repeat(57)}...`;
    expect(serverErrorsByIssue(message, [long])).toEqual({ i1: { note: message } });
  });
});

describe("checklist ticks", () => {
  test("only while In progress, online and not from History", () => {
    expect(canTickSteps("IN_PROGRESS", false, false)).toBe(true);
    expect(canTickSteps("ASSIGNED", false, false)).toBe(false);
    expect(canTickSteps("IN_PROGRESS", true, false)).toBe(false);
    expect(canTickSteps("IN_PROGRESS", false, true)).toBe(false);
  });

  test("withStep sets one step and leaves the rest", () => {
    const ticket = {
      issues: [
        issue({
          steps: [
            { id: "s1", position: 1, text: "Lift", checkedAt: null },
            { id: "s2", position: 2, text: "Check pads", checkedAt: null },
          ],
        }),
      ],
    };
    const next = withStep(ticket, "i1", "s2", "2026-12-01T00:00:00.000Z");
    expect(next.issues[0].steps.map((s) => s.checkedAt)).toEqual([null, "2026-12-01T00:00:00.000Z"]);
    expect(ticket.issues[0].steps[1].checkedAt).toBeNull();
  });

  test("blockedBy codes read as words", () => {
    expect(blockedReason("beforePhoto")).toBe("Add a Before photo first.");
    expect(blockedReason("afterPhoto")).toBe("Add an After photo first.");
    expect(blockedReason(null)).toBeNull();
  });
});

describe("History's offline search", () => {
  const ticket = { vehiclePlate: "NBC 1234", repairNumber: "RPR-2026-0042" };
  test("matches the plate or the repair number, ignoring case and spaces", () => {
    expect(matchesSearch(ticket, "nbc1234")).toBe(true);
    expect(matchesSearch(ticket, "0042")).toBe(true);
    expect(matchesSearch(ticket, "XYZ")).toBe(false);
    expect(matchesSearch(ticket, " ")).toBe(true);
  });
});

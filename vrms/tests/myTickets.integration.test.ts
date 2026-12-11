// VRMS spec 0035 child 0002, K6: My tickets' sections, due pills, Waiting cards, Done weeks,
// the working on bar's pick and the search (AC-7 to AC-10, AC-12).
import {
  doneGroups,
  doneLine,
  dueChip,
  duePill,
  hoursText,
  mergeServerDone,
  searchLine,
  priorityTag,
  searchCache,
  sentBackTimes,
  stepProgress,
  toDoSections,
  waitingCards,
  weekStart,
  workingOnTicket,
} from "../logic/myTickets";
import type { TicketDetail, TicketView } from "../types";

function t(id: string, over: Partial<TicketView> = {}): TicketView {
  return {
    id,
    repairNumber: `R-${id}`,
    status: "ASSIGNED",
    vehiclePlate: `NAB ${id}`,
    vehicleModel: "Isuzu",
    driverName: null,
    garageLocation: "Main",
    priority: "MEDIUM",
    dueAt: null,
    issueDescription: "Brakes grind",
    updatedAt: "2026-12-03T00:00:00.000Z",
    closedAt: null,
    issues: [],
    mechanics: [],
    ...over,
  };
}

// Thursday 3 December 2026, 10:00 local (the week started Monday 30 November)
const NOW = new Date(2026, 11, 3, 10, 0, 0);
const at = (days: number, hours = 0) => new Date(NOW.getTime() + days * 86_400_000 + hours * 3_600_000).toISOString();

describe("To do sections (AC-7)", () => {
  it("splits sent back, in progress with on hold, and to start, each by due date", () => {
    const mine = [
      t("a", { status: "ASSIGNED", dueAt: at(2) }),
      t("b", { status: "IN_PROGRESS", dueAt: at(1) }),
      t("c", { status: "ON_HOLD", dueAt: at(-1) }),
      t("d", { status: "IN_PROGRESS" }),
      t("e", { status: "IN_PROGRESS", dueAt: at(3) }),
      t("f", { status: "OUTSOURCED" }),
      t("g", { status: "PENDING_APPROVAL" }),
      t("h", { status: "FOR_VERIFICATION" }),
      t("i", { status: "ASSIGNED", dueAt: at(1) }),
    ];
    const sections = toDoSections(mine, new Set(["e"]));
    expect(sections.sentBack.map((x) => x.id)).toEqual(["e"]);
    expect(sections.inProgress.map((x) => x.id)).toEqual(["c", "b", "d"]);
    expect(sections.toStart.map((x) => x.id)).toEqual(["i", "a"]);
  });

  it("puts a Critical truck first, then the rest by due date (build 5, F-1)", () => {
    const at = (days: number) => new Date(Date.UTC(2026, 11, 3 + days)).toISOString();
    const mine = [
      t("low", { dueAt: at(0), priority: "LOW" }),
      t("crit", { dueAt: at(1), priority: "CRITICAL" }),
      t("high", { dueAt: at(-1), priority: "HIGH" }),
      t("crit2", { priority: "CRITICAL" }),
    ];
    expect(toDoSections(mine, new Set()).toStart.map((x) => x.id)).toEqual(["crit", "crit2", "high", "low"]);
  });

  it("says Sent back N times only above 1, and hides it until the server sends the count", () => {
    expect(sentBackTimes({ sendBackCount: 2 })).toBe("Sent back 2 times");
    expect(sentBackTimes({ sendBackCount: 1 })).toBeNull();
    expect(sentBackTimes({})).toBeNull();
  });

  it("labels only Critical and High", () => {
    expect(priorityTag("CRITICAL")).toBe("Critical");
    expect(priorityTag("HIGH")).toBe("High");
    expect(priorityTag("MEDIUM")).toBeNull();
    expect(priorityTag("LOW")).toBeNull();
  });
});

describe("due pill (AC-7)", () => {
  const due = (dueAt: string, dueSoonAt: string | null = null, status = "IN_PROGRESS") => duePill({ dueAt, dueSoonAt, status }, NOW);

  it("is red when late: days, or Late under a day", () => {
    expect(due(at(-2, -1))).toEqual({ tone: "late", text: "2 days late" });
    expect(due(at(-1, -1))).toEqual({ tone: "late", text: "1 day late" });
    expect(due(at(0, -3))).toEqual({ tone: "late", text: "Late" });
  });

  it("is amber once due soon: today, tomorrow, else the weekday", () => {
    expect(due(at(0, 5), at(-1))).toEqual({ tone: "soon", text: "Due today" });
    expect(due(at(1), at(-1))).toEqual({ tone: "soon", text: "Due tomorrow" });
    expect(due(at(3), at(-1))).toEqual({ tone: "soon", text: "Sunday" });
  });

  it("shows nothing before due soon, without a due date, or once closed", () => {
    expect(due(at(3), at(1))).toBeNull();
    expect(due(at(3))).toBeNull();
    expect(duePill({ dueAt: null, status: "ASSIGNED" }, NOW)).toBeNull();
    expect(due(at(-2), null, "CLOSED")).toBeNull();
  });
});

describe("Waiting (AC-8)", () => {
  it("holds your For verification jobs and your own pending transfer requests", () => {
    const request = { id: "q1", status: "PENDING", requestedByUserId: "me" } as TicketDetail["transferRequest"];
    const someoneElses = { id: "q2", status: "PENDING", requestedByUserId: "other" } as TicketDetail["transferRequest"];
    const details = new Map<string, TicketDetail>([
      ["b", { transferRequest: request } as TicketDetail],
      ["c", { transferRequest: someoneElses } as TicketDetail],
    ]);
    const cards = waitingCards([t("a", { status: "FOR_VERIFICATION" }), t("b", { status: "IN_PROGRESS" }), t("c", { status: "IN_PROGRESS" })], details, "me");
    expect(cards.map((card) => `${card.kind} ${card.ticket.id}`)).toEqual(["verification a", "transfer b"]);
  });
});

describe("Done (AC-9)", () => {
  it("sums the issues' hours", () => {
    expect(doneLine({ issues: [{ hoursSpent: 2 }, { hoursSpent: 1.5 }, { hoursSpent: null }] } as never)).toBe("Verified · 3.5 h");
    expect(doneLine({ issues: [{ hoursSpent: null }] } as never)).toBe("Verified");
    expect(hoursText(1)).toBe("1.0 h");
    expect(hoursText(0.25)).toBe("0.25 h");
  });

  it("weeks start on Monday", () => {
    expect(new Date(weekStart(NOW)).getDay()).toBe(1);
    expect(new Date(weekStart(NOW)).getDate()).toBe(30);
    // A Sunday belongs to the week that started six days before
    expect(new Date(weekStart(new Date(2026, 11, 6, 23))).getDate()).toBe(30);
    expect(new Date(weekStart(new Date(2026, 11, 7, 0, 1))).getDate()).toBe(7);
  });

  it("groups newest first into This week, Last week, Earlier, leaving empty groups out", () => {
    const groups = doneGroups(
      [
        t("old", { closedAt: new Date(2026, 10, 20).toISOString() }),
        t("mon", { closedAt: new Date(2026, 11, 1, 8).toISOString() }),
        t("last", { closedAt: new Date(2026, 10, 25).toISOString() }),
        t("today", { closedAt: new Date(2026, 11, 3, 9).toISOString() }),
      ],
      NOW,
    );
    expect(groups.map((group) => [group.title, group.tickets.map((x) => x.id)])).toEqual([
      ["This week", ["today", "mon"]],
      ["Last week", ["last"]],
      ["Earlier", ["old"]],
    ]);
    expect(doneGroups([t("x", { closedAt: new Date(2026, 11, 2).toISOString() })], NOW).map((g) => g.title)).toEqual(["This week"]);
  });
});

describe("working on bar (AC-10)", () => {
  const steps = (...checked: boolean[]) => checked.map((c, i) => ({ id: `s${i}`, position: 10 - i, text: `Step ${10 - i}`, checkedAt: c ? "x" : null }));

  it("counts ticked over total and names the first unticked step by position", () => {
    const progress = stepProgress({ issues: [{ steps: steps(true, false, true) }, { steps: steps(false) }] } as never);
    expect(progress).toEqual({ ticked: 2, total: 4, next: "Step 9" });
  });

  it("picks the last worked ticket while still In progress, else the earliest due", () => {
    const mine = [t("a", { status: "IN_PROGRESS", dueAt: at(2) }), t("b", { status: "IN_PROGRESS", dueAt: at(1) }), t("c", { status: "ASSIGNED", dueAt: at(0) })];
    expect(workingOnTicket(mine, "a")?.id).toBe("a");
    expect(workingOnTicket(mine, "c")?.id).toBe("b");
    expect(workingOnTicket(mine, null)?.id).toBe("b");
    expect(workingOnTicket([t("c")], null)).toBeNull();
  });
});

describe("search (AC-12)", () => {
  const entries = [
    { ticket: t("1", { vehiclePlate: "NAB 1234", status: "IN_PROGRESS" }), lists: ["mine"] },
    { ticket: t("2", { status: "FOR_VERIFICATION", issues: [{ description: "Alternator not charging" }] as never }), lists: ["mine"] },
    { ticket: t("3", { status: "CLOSED", repairNumber: "R-2026-0042" }), lists: ["done"] },
    { ticket: t("4", { status: "IN_PROGRESS" }), lists: ["signoff"] },
  ];

  it("matches plate, repair number and issue text, grouped by tab", () => {
    expect(searchCache(entries, "nab1234").toDo.map((x) => x.id)).toEqual(["1"]);
    expect(searchCache(entries, "alternator").waiting.map((x) => x.id)).toEqual(["2"]);
    expect(searchCache(entries, "0042").done.map((x) => x.id)).toEqual(["3"]);
  });

  it("leaves out tickets that are not yours and an empty term", () => {
    expect(searchCache(entries, "R-4")).toEqual({ toDo: [], waiting: [], done: [] });
    expect(searchCache(entries, "  ")).toEqual({ toDo: [], waiting: [], done: [] });
  });

  it("adds the server's older closed tickets under Done without repeats", () => {
    const merged = mergeServerDone(searchCache(entries, "0042"), [t("3", { status: "CLOSED" }), t("9", { status: "CLOSED" })]);
    expect(merged.done.map((x) => x.id)).toEqual(["3", "9"]);
  });

  it("keeps cancelled history hits out of Done", () => {
    const merged = mergeServerDone(searchCache(entries, "0042"), [t("9", { status: "CANCELLED" })]);
    expect(merged.done.map((x) => x.id)).toEqual(["3"]);
  });

  it("gives a history hit without issues the repair number as its line (build 5, R2 crash)", () => {
    const hit = { repairNumber: "REP-20261130-Y4H7" } as unknown as TicketView;
    expect(searchLine(hit)).toBe("REP-20261130-Y4H7");
    expect(searchLine({ issueDescription: "", issues: [{ description: "Brakes squeal" }], repairNumber: "R-1" } as unknown as TicketView)).toBe("Brakes squeal");
  });
});

describe("H3 due chip on the ticket header", () => {
  // NOW is Thu 3 Dec 2026, 10:00 local
  const chip = (dueAt: string | null, dueSoonAt: string | null = null, status = "IN_PROGRESS") => dueChip({ dueAt, dueSoonAt, status }, NOW);
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0, 0).toISOString();

  it("is always shown on an open ticket with a date, with its time", () => {
    expect(chip(at(1, 17))).toEqual({ tone: "late", text: "1 day late" });
    expect(chip(at(3, 17))).toEqual({ tone: "soon", text: "Due today, 17:00" });
    expect(chip(at(4, 17))).toEqual({ tone: "plain", text: "Due tomorrow, 17:00" });
    expect(chip(at(4, 17), at(3, 9))).toEqual({ tone: "soon", text: "Due tomorrow, 17:00" });
    expect(chip(at(5, 9))).toEqual({ tone: "plain", text: "Due Sat, 09:00" });
    expect(chip(at(14, 9))).toEqual({ tone: "plain", text: "Due Dec 14" });
  });

  it("is hidden with no date or once the ticket is finished", () => {
    expect(chip(null)).toBeNull();
    expect(chip(at(1, 17), null, "CLOSED")).toBeNull();
  });
});

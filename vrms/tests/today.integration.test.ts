// VRMS spec 0035 child 0002, AC-35 (D3): the Repairs rows on the Dashboard's Today.
import { chiefSummary, sentBackIdsFrom, todayItems } from "../logic/today";
import type { TicketDetail, TicketView } from "../types";

const now = new Date(2026, 11, 3, 10, 0);
const at = (days: number, hour = 17) => new Date(2026, 11, 3 + days, hour, 0).toISOString();
const ticket = (id: string, status: string, dueAt: string | null, dueSoonAt: string | null = null) =>
  ({ id, status, dueAt, dueSoonAt, vehiclePlate: `P-${id}`, issueDescription: `Issue ${id}` }) as unknown as TicketView;

describe("today items", () => {
  it("marks late, due today and in progress by the My tickets day rule", () => {
    const items = todayItems(
      [
        ticket("late", "IN_PROGRESS", at(-1)),
        ticket("today", "ASSIGNED", at(0), at(-1)),
        ticket("hold", "ON_HOLD", at(5)),
        ticket("work", "IN_PROGRESS", null),
      ],
      new Set(),
      now,
    );
    expect(items.map((item) => [item.ticketId, item.state])).toEqual([
      ["late", "late"],
      ["today", "dueToday"],
      ["hold", "inProgress"],
      ["work", "inProgress"],
    ]);
  });

  it("leaves out tickets not started and not due, and finished ones", () => {
    expect(todayItems([ticket("later", "ASSIGNED", at(4)), ticket("done", "CLOSED", at(-2)), ticket("check", "FOR_VERIFICATION", at(-1))], new Set(), now)).toEqual([]);
  });

  it("keeps a sent back ticket's own date and adds its label", () => {
    const [item] = todayItems([ticket("back", "IN_PROGRESS", at(-2))], new Set(["back"]), now);
    expect(item).toMatchObject({ state: "late", sentBack: true, plate: "P-back", issue: "Issue back" });
  });
});

describe("sent back ids", () => {
  it("uses the server's ids, else an In progress ticket whose cached detail has a send back", () => {
    const mine = [ticket("a", "IN_PROGRESS", null), ticket("b", "ASSIGNED", null)];
    const details = new Map([
      ["a", { lastRejection: { remarks: "Again" } } as unknown as TicketDetail],
      ["b", { lastRejection: { remarks: "Old" } } as unknown as TicketDetail],
    ]);
    expect([...sentBackIdsFrom(null, mine, details)]).toEqual(["a"]);
    expect([...sentBackIdsFrom(new Set(["z"]), mine, details)]).toEqual(["z"]);
  });
});

describe("chief summary", () => {
  it("shows only for To check and only when something waits", () => {
    expect(chiefSummary(true, 3, 1)).toEqual({ toCheck: 3, transfers: 1 });
    expect(chiefSummary(true, 0, 0)).toBeNull();
    expect(chiefSummary(false, 3, 1)).toBeNull();
  });
});

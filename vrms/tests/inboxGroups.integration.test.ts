// VRMS spec 0035 child 0002, task 8 (AC-31, AC-32): the grouped Inbox's names, now tags and local
// read changes.
import type { VrmsGroupItem, VrmsInboxGroup } from "../../services/inboxRows";
import { appendGroups, cachedPageFor, nowTagFor, readTicketLocally, vrmsEventName } from "../logic/inboxGroups";

const item = (id: string, over: Partial<VrmsGroupItem> = {}): VrmsGroupItem => ({
  id,
  source: "vrms",
  type: "ticket.assigned",
  title: `Title ${id}`,
  message: "",
  severity: "info",
  isRead: false,
  readAt: null,
  createdAt: "2026-12-03T08:00:00.000Z",
  actorName: null,
  repairTicketId: "t1",
  actionTarget: null,
  ...over,
});

const group = (key: string, items: VrmsGroupItem[], ticketId: string | null = key): VrmsInboxGroup => ({
  key,
  ticket: ticketId ? { id: ticketId, repairNumber: "RT-1", plate: "ABC 123" } : null,
  latest: items[0],
  items,
  itemCount: items.length,
  unreadCount: items.filter((one) => !one.isRead).length,
});

describe("event names", () => {
  it("gives every known type a short name and an unknown one its title", () => {
    expect(vrmsEventName("ticket.sent_back")).toBe("Sent back");
    expect(vrmsEventName("transfer.rejected")).toBe("Transfer turned down");
    expect(vrmsEventName("ticket.new_kind", "Something new")).toBe("Something new");
    expect(vrmsEventName("ticket.new_kind")).toBe("ticket.new_kind");
  });
});

describe("now tag", () => {
  const latest = { type: "ticket.verify_requested", createdAt: "2026-12-03T08:00:00.000Z" };

  it("tells what is true now when the ticket moved on after the newest item", () => {
    expect(nowTagFor({ status: "CLOSED", statusChangedAt: "2026-12-03T09:00:00.000Z" }, latest)).toBe("Closed");
    expect(nowTagFor({ status: "IN_PROGRESS", statusChangedAt: "2026-12-03T09:00:00.000Z" }, latest)).toBe("Now in progress");
  });

  it("stays quiet when nothing moved, the status matches, or the ticket isn't cached", () => {
    expect(nowTagFor({ status: "CLOSED", statusChangedAt: "2026-12-03T07:00:00.000Z" }, latest)).toBeNull();
    expect(nowTagFor({ status: "FOR_VERIFICATION", statusChangedAt: "2026-12-03T09:00:00.000Z" }, latest)).toBeNull();
    expect(nowTagFor({ status: "CLOSED" }, latest)).toBeNull();
    expect(nowTagFor(undefined, latest)).toBeNull();
  });
});

describe("local reads and pages", () => {
  it("reads one ticket's group and leaves the others", () => {
    const groups = [group("t1", [item("a"), item("b", { isRead: true, readAt: "x" })]), group("t2", [item("c", { repairTicketId: "t2" })])];
    const next = readTicketLocally(groups, "t1", "now");
    expect(next[0].unreadCount).toBe(0);
    expect(next[0].items.map((one) => one.readAt)).toEqual(["now", "x"]);
    expect(next[0].latest.isRead).toBe(true);
    expect(next[1]).toBe(groups[1]);
  });

  it("appends an older page without repeating a group", () => {
    const loaded = [group("t1", [item("a")])];
    expect(appendGroups(loaded, [group("t1", [item("a")]), group("t3", [item("d")])]).map((one) => one.key)).toEqual(["t1", "t3"]);
  });

  it("uses the offline copy only for the person who saved it", () => {
    const page = { userId: "u1", groups: [], nextCursor: null, unreadGroups: 2, savedAt: "x" };
    expect(cachedPageFor(page, "u1")).toBe(page);
    expect(cachedPageFor(page, "u2")).toBeNull();
    expect(cachedPageFor(null, "u1")).toBeNull();
  });
});

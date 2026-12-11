// VRMS spec 0035 child 0002, task 8 (AC-31, AC-32): the grouped Inbox's names, now tags and local
// read changes.
import type { VrmsGroupItem, VrmsInboxGroup } from "../../services/inboxRows";
import { appendGroups, cachedPageFor, keepLocalReads, nowTagFor, readAllLocally, readTicketLocally, refreshFirstPage, vrmsEventName } from "../logic/inboxGroups";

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

  it("keeps the older pages and their place when the first page refreshes", () => {
    const t = (hour: number) => `2026-12-03T${String(hour).padStart(2, "0")}:00:00.000Z`;
    const loaded = [group("t1", [item("a", { createdAt: t(9) })]), group("t2", [item("b", { createdAt: t(8), repairTicketId: "t2" })]), group("t3", [item("c", { createdAt: t(2), repairTicketId: "t3" })])];
    const page = [group("t9", [item("z", { createdAt: t(10), repairTicketId: "t9" })]), group("t1", [item("a", { createdAt: t(9) })])];
    expect(refreshFirstPage(loaded, page, true).map((one) => one.key)).toEqual(["t9", "t1", "t2", "t3"]);
    expect(refreshFirstPage(loaded, page, false).map((one) => one.key)).toEqual(["t9", "t1"]);
  });

  it("marks every group read at once for Mark all as read", () => {
    const groups = [group("t1", [item("a"), item("b")]), group("t2", [item("c", { isRead: true, readAt: "x", repairTicketId: "t2" })])];
    const next = readAllLocally(groups, "now");
    expect(next.map((one) => one.unreadCount)).toEqual([0, 0]);
    expect(next[0].items.every((one) => one.isRead && one.readAt === "now")).toBe(true);
    expect(next[1]).toBe(groups[1]);
  });

  it("uses the offline copy only for the person who saved it", () => {
    const page = { userId: "u1", groups: [], nextCursor: null, unreadGroups: 2, savedAt: "x" };
    expect(cachedPageFor(page, "u1")).toBe(page);
    expect(cachedPageFor(page, "u2")).toBeNull();
    expect(cachedPageFor(null, "u1")).toBeNull();
  });
});

describe("reads made on the phone (AC-32)", () => {
  const reads = new Map([["t1", "2026-12-03T08:05:00.000Z"]]);

  it("keeps a ticket read when an answer that left before the read comes back unread", () => {
    const stale = [group("t1", [item("a"), item("b")]), group("t2", [item("c")])];
    const kept = keepLocalReads(stale, reads);
    expect(kept.groups[0].unreadCount).toBe(0);
    expect(kept.groups[0].items.every((one) => one.isRead)).toBe(true);
    expect(kept.groups[1].unreadCount).toBe(1);
    expect(kept).toMatchObject({ forcedRead: 1, stillAhead: ["t1"] });
  });

  it("shows an item newer than the read as unread, and forgets reads the server caught up with", () => {
    const newer = [group("t1", [item("d", { createdAt: "2026-12-03T08:06:00.000Z" })])];
    expect(keepLocalReads(newer, reads)).toMatchObject({ forcedRead: 0, stillAhead: [] });
    expect(keepLocalReads(newer, reads).groups[0].unreadCount).toBe(1);
    const caughtUp = [group("t1", [item("a", { isRead: true })])];
    expect(keepLocalReads(caughtUp, reads)).toMatchObject({ forcedRead: 0, stillAhead: [] });
  });
});

describe("spec 0049, AC-19: the hold notifications", () => {
  it("have short names and the status they leave", () => {
    expect(vrmsEventName("hold.requested")).toBe("Hold to confirm");
    expect(vrmsEventName("hold.confirmed")).toBe("Hold confirmed");
    expect(vrmsEventName("hold.rejected")).toBe("Hold rejected");
    expect(vrmsEventName("hold.late")).toBe("Parts late");
    const latest = { type: "hold.requested", createdAt: "2026-12-10T01:00:00Z" };
    expect(nowTagFor({ status: "ON_HOLD", statusChangedAt: "2026-12-10T02:00:00Z" }, latest)).toBeNull();
    expect(nowTagFor({ status: "IN_PROGRESS", statusChangedAt: "2026-12-10T02:00:00Z" }, latest)).toBe("Now in progress");
  });
});

import { groupFlatItems } from "../services/vrmsInboxStub";
import type { VrmsInboxItem } from "../vrms/logic/inboxMerge";
jest.mock("../vrms/api/client", () => ({ vrmsApi: { patch: jest.fn() } }));

function item(id: string, ticket: string | null, createdAt: string, isRead: boolean): VrmsInboxItem {
  return {
    id, source: "vrms", type: "ticket.sent_back", title: "Sent back", message: id, severity: "INFO",
    isRead, readAt: null, createdAt, actorName: null, repairTicketId: ticket,
    actionTarget: ticket ? { type: "REPAIR_TICKET", id: ticket } : null,
  };
}

test("groups flat items by ticket, newest group and item first; a ticketless item stands alone", () => {
  const groups = groupFlatItems([
    item("a", "t1", "2026-12-01T10:00:00.000Z", true),
    item("b", "t2", "2026-12-03T10:00:00.000Z", false),
    item("c", "t1", "2026-12-02T10:00:00.000Z", false),
    item("d", null, "2026-11-30T10:00:00.000Z", true),
  ]);
  expect(groups.map((g) => [g.key, g.latest.id, g.itemCount, g.unreadCount])).toEqual([
    ["t2", "b", 1, 1],
    ["t1", "c", 2, 1],
    ["d", "d", 1, 0],
  ]);
  expect(groups[2].ticket).toBeNull();
});

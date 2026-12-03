import { todayItems } from "../services/vrmsTodayStub";
import type { TicketView } from "../vrms/types";
jest.mock("../vrms/api/endpoints", () => ({ fetchSentBackIds: jest.fn() }));
jest.mock("../vrms/hooks/useTicketList", () => ({ useTicketList: jest.fn() }));

const now = new Date(2026, 11, 3, 12, 0);
const t = (id: string, status: string, dueAt: Date | null) =>
  ({ id, status, vehiclePlate: `P-${id}`, issueDescription: id, dueAt: dueAt?.toISOString() ?? null }) as TicketView;

test("late, due today and in progress make Today; assigned with a later date and done do not", () => {
  const items = todayItems(
    [
      t("late", "ASSIGNED", new Date(2026, 11, 2, 9)),
      t("today", "ASSIGNED", new Date(2026, 11, 3, 17)),
      t("later", "ASSIGNED", new Date(2026, 11, 9)),
      t("working", "IN_PROGRESS", null),
      t("done", "COMPLETED", new Date(2026, 11, 1)),
    ],
    new Set(["working"]),
    now,
  );
  expect(items.map((i) => [i.ticketId, i.state, i.sentBack])).toEqual([
    ["late", "late", false],
    ["today", "dueToday", false],
    ["working", "inProgress", true],
  ]);
});

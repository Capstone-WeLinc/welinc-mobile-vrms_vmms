import { readList } from "../repositories/ticketCache";
import { allWaitingRows } from "../repositories/outbox";

jest.mock("../../database/database", () => ({
  getDatabase: jest.fn(async () => ({
    execAsync: async () => undefined,
    getFirstAsync: async () => ({ value: "5" }),
    getAllAsync: async (sql: string) =>
      sql.includes("FROM vrms_tickets")
        ? ["t1", "t2"].map((id) => ({ json: JSON.stringify({ id, status: "IN_PROGRESS" }), pending_count: 0 }))
        : [{ name: "in_signoff" }, { name: "in_done" }, { name: "pending_count" }],
    runAsync: async () => undefined,
  })),
}));
jest.mock("../repositories/outbox", () => ({ allWaitingRows: jest.fn() }));

test("a list shows a ticket under the status a waiting move gave it", async () => {
  (allWaitingRows as jest.Mock).mockResolvedValue([
    { target_id: "t1", kind: "ticket.status", payload: JSON.stringify({ status: "FOR_VERIFICATION" }), state: "waiting", created_at: "2026-12-21T01:00:00.000Z" },
  ]);
  expect((await readList("u1", "mine")).map((ticket) => ticket.status)).toEqual(["FOR_VERIFICATION", "IN_PROGRESS"]);
});

import { lateCount, matchesPlate, openEmptyText, openRowActions, openRows, openSearchParams, otherOpenHits, showsOpenList } from "../logic/openTickets";
import { teamTicket, type TeamTicket } from "../logic/team";
import type { TicketView, VrmsPermissions } from "../types";

const now = new Date("2026-12-04T15:20:00");
const at = (time: string) => new Date(`2026-12-04T${time}:00`).toISOString();
const keys = (...list: string[]): VrmsPermissions => ({ keys: list, version: 1, modules: {}, inRoster: true });

const job = (id: string, more: Partial<TeamTicket> = {}): TeamTicket => ({
  id, vehiclePlate: id.toUpperCase(), repairNumber: `RT-${id}`, issueDescription: "Brakes", status: "IN_PROGRESS", priority: "MEDIUM",
  dueAt: at("18:00"), updatedAt: at("09:00"), mechanics: [], ...more,
});

const tickets = [
  job("kab 123", { dueAt: at("14:00") }),
  job("nbc 555", { dueAt: at("16:00") }),
  job("zzz 900", { priority: "CRITICAL", dueAt: null }),
  job("old 111", { dueAt: at("09:00"), status: "ON_HOLD" }),
];

test("the All open list needs ticket.view_all, as the server's view=open", () => {
  expect(showsOpenList(keys("ticket.view_all"))).toBe(true);
  expect(showsOpenList(keys("ticket.assign"))).toBe(false);
  expect(showsOpenList(null)).toBe(false);
});

test("All puts Critical first, then the earliest due; Late keeps only late tickets (a held one is not late)", () => {
  expect(openRows(tickets, "all", "", now).map((one) => one.id)).toEqual(["zzz 900", "old 111", "kab 123", "nbc 555"]);
  expect(openRows(tickets, "late", "", now).map((one) => one.id)).toEqual(["kab 123"]);
  expect(lateCount(tickets, now)).toBe(1);
});

test("the plate filter ignores spaces and case and also finds the repair number", () => {
  expect(matchesPlate(job("kab 123"), "kab123")).toBe(true);
  expect(matchesPlate(job("kab 123"), "RT-kab")).toBe(true);
  expect(matchesPlate(job("kab 123"), "nbc")).toBe(false);
  expect(openRows(tickets, "all", "NBC 5", now).map((one) => one.id)).toEqual(["nbc 555"]);
});

test("a row offers what the ticket's can allows, else the keys; never on a shop or closed ticket", () => {
  expect(openRowActions(job("a"), keys("ticket.assign", "ticket.due_date.edit"))).toEqual({ reassign: true, moveDue: true });
  expect(openRowActions(job("a", { can: { work: false, verify: false, editCosts: false, assign: false, editChecklist: false, editDueDate: true } }), keys("ticket.assign"))).toEqual({ reassign: false, moveDue: true });
  expect(openRowActions(job("a", { status: "OUTSOURCED" }), keys("ticket.assign"))).toEqual({ reassign: false, moveDue: false });
  expect(openRowActions(job("a", { status: "ON_HOLD" }), keys("ticket.assign", "ticket.due_date.edit"))).toEqual({ reassign: true, moveDue: false });
});

test("the empty line says what would show", () => {
  expect(openEmptyText("late", "").title).toBe("Nothing late");
  expect(openEmptyText("all", "").title).toBe("No open repair tickets");
  expect(openEmptyText("all", "kab").title).toBe("No matches");
});

test("Team's kept copy of a ticket carries its repair number and can for the list", () => {
  const view = { ...job("x"), repairNumber: "RT-9", vehicleModel: "Isuzu", can: { assign: true } } as unknown as TicketView;
  expect(teamTicket(view)).toMatchObject({ repairNumber: "RT-9", can: { assign: true } });
});

test("a chief's plate search asks view=open with the typed words, and skips tickets already shown", () => {
  expect(openSearchParams(" kab 1 ")).toEqual({ view: "open", search: "kab 1", page: 1, limit: 20 });
  expect(openSearchParams("kab", "g1")).toMatchObject({ garageId: "g1" });
  const hits = [job("a"), job("b"), job("c", { status: "CLOSED" })];
  expect(otherOpenHits([{ id: "a" }], hits).map((one) => one.id)).toEqual(["b"]);
});

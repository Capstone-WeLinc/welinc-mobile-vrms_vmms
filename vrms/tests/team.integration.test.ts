import type { RosterRow } from "../logic/decisions";
import { lateCount, openRows } from "../logic/openTickets";
import { buildTeam, checkedLine, jobState, lateSpan, type TeamTicket } from "../logic/team";

const now = new Date("2026-12-04T15:20:00");
const at = (time: string) => new Date(`2026-12-04T${time}:00`).toISOString();

const person = (id: string, name: string, more: Partial<RosterRow> = {}): RosterRow => ({
  mechanicId: id, authUserId: `auth-${id}`, name, isActive: true, assignable: true, total: 0, occupied: false, ...more,
});
const job = (id: string, who: string[], more: Partial<TeamTicket> = {}): TeamTicket => ({
  id, vehiclePlate: id.toUpperCase(), issueDescription: "Brakes", status: "IN_PROGRESS", priority: "MEDIUM",
  dueAt: at("18:00"), updatedAt: at("09:00"), mechanics: who.map((one) => ({ id: one, name: one })), ...more,
});

const roster = [person("chief", "Ramon"), person("ana", "Ana"), person("juan", "Juan"), person("luis", "Luis"), person("pedro", "Pedro"), person("gone", "Gone", { isActive: false })];
const tickets = [
  job("t1", ["pedro"], { dueAt: at("14:00") }),
  job("t2", ["luis"]),
  job("t3", ["luis"], { status: "ASSIGNED" }),
  job("t4", ["juan"], { status: "ON_HOLD" }),
  job("t5", ["ana"], { status: "FOR_VERIFICATION" }),
  job("t6", [], { status: "OPEN" }),
  job("t7", [], { status: "OUTSOURCED" }),
  job("t8", ["chief"]),
];

test("Team lists the mechanics late first, without the chief or people who left", () => {
  const team = buildTeam(roster, tickets, "auth-chief", now);
  expect(team.people.map((one) => [one.name, one.chip.text])).toEqual([
    ["Pedro", "Late 1 h 20 min"], ["Luis", "2 jobs"], ["Juan", "On hold"], ["Ana", "Free"],
  ]);
  expect(team.people[3].line).toBe("T5 waits for a check");
});

test("a truck at an outside shop is not a job nobody is on", () => {
  const team = buildTeam(roster, tickets, "auth-chief", now);
  expect(team.nobody.map((one) => one.id)).toEqual(["t6"]);
  expect(team.stats).toEqual({ open: 8, late: 1, nobody: 1, free: 1 });
});

test("someone switched off stays listed while they hold a job", () => {
  const team = buildTeam(roster, [job("t9", ["gone"])], "auth-chief", now);
  expect(team.people.find((one) => one.id === "gone")?.chip.text).toBe("Not active");
});

test("late spans and job states read plainly", () => {
  expect([5, 60, 80, 3000].map((minutes) => lateSpan(minutes * 60_000))).toEqual(["Late 5 min", "Late 1 h", "Late 1 h 20 min", "Late 2 days"]);
  expect(jobState({ status: "IN_PROGRESS", transferPending: true }).toLowerCase()).toBe("in progress · asked to hand over");
});

test("a checked job names its mechanic once the server sends one", () => {
  const row = { id: "1", vehiclePlate: "KAB 1093", vehicleModel: "Isuzu", verifiedAt: at("11:20"), closedAt: null };
  expect(checkedLine(row, now)).toBe("Verified by you 11:20");
  expect(checkedLine({ ...row, mechanics: [{ id: "ana", name: "Ana Reyes" }] }, now)).toBe("Ana · verified by you 11:20");
});

// Spec 0049, AC-14 and the server's isLate: Team and the Late list it opens use one rule
test("a held ticket is late by its hold's date, not its due date, and Pending approval is never late", () => {
  const held = (id: string, expectedAt: string, more: Partial<TeamTicket> = {}) =>
    job(id, ["juan"], { status: "ON_HOLD", dueAt: at("10:00"), hold: { reasonName: "Waiting for parts", startedAt: at("09:00"), expectedAt, decision: "CONFIRMED", late: false }, ...more });
  const notLate = buildTeam(roster, [held("h1", at("17:00")), job("p1", ["ana"], { status: "PENDING_APPROVAL", dueAt: at("10:00") })], "auth-chief", now);
  expect(notLate.stats.late).toBe(0);
  expect(notLate.people.find((one) => one.name === "Juan")?.chip.text).toBe("On hold");
  const late = buildTeam(roster, [held("h2", at("13:20"))], "auth-chief", now);
  expect(late.stats.late).toBe(1);
  expect(late.people[0].chip).toEqual({ text: "Late 2 h", tone: "late" });
  expect(openRows([held("h1", at("17:00")), held("h2", at("13:20"))], "late", "", now).map((one) => one.id)).toEqual(["h2"]);
  expect(lateCount([held("h1", at("17:00")), held("h2", at("13:20"))], now)).toBe(1);
});

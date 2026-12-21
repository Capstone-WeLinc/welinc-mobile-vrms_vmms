import type { MaintenanceSchedule } from "../database/tables";
import type { NotificationPreference, NotificationPreferences } from "../vrms/logic/push";
import { buildTodayRows, syncPill, todayPill, vmmsTodaySchedules, type VrmsTodayItem } from "../services/todayList";
import {
  backToDefault,
  preferenceBanners,
  preferenceMarks,
  repairsSummary,
  resetAll,
  sheetPosition,
} from "../services/repairNotifications";

function schedule(id: string, status: string, startDate: string | null, over: Partial<MaintenanceSchedule> = {}): MaintenanceSchedule {
  return {
    id,
    workOrderNumber: `WO-${id}`,
    vehicleId: "v1",
    title: "Oil change",
    garageId: null,
    status: status as MaintenanceSchedule["status"],
    priority: "MEDIUM",
    startDate,
    assignedMechanic: null,
    assignedMechanicId: "me",
    chiefMechanicId: "chief",
    accountType: null,
    checklistTemplateId: null,
    odometerReading: null,
    triggerType: null,
    intervalKm: null,
    bufferDistanceKm: null,
    startingReferenceReadingKm: null,
    intervalType: null,
    startReferenceDate: null,
    previousScheduleId: null,
    partsCost: null,
    laborCost: null,
    totalCost: null,
    workOrderProgress: null,
    deletedAt: null,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    ...over,
  };
}

function repair(ticketId: string, state: VrmsTodayItem["state"], dueAt: string | null): VrmsTodayItem {
  return { ticketId, plate: "ABC 1234", issue: "Brakes", state, sentBack: false, dueAt };
}

describe("Today list (AC-35)", () => {
  test("keeps only OVERDUE and DUE work orders that are yours by VMMS's rule and not deleted", () => {
    const all = [
      schedule("a", "OVERDUE", null),
      schedule("b", "DUE", null),
      schedule("c", "SCHEDULED", null),
      schedule("d", "DUE", null, { assignedMechanicId: "someone" }),
      schedule("e", "DUE", null, { deletedAt: "2026-12-01T00:00:00.000Z" }),
    ];
    expect(vmmsTodaySchedules(all, "me", "mechanic").map((s) => s.id)).toEqual(["a", "b"]);
    // The chief matches by chiefMechanicId, so another mechanic's DUE work order counts
    expect(vmmsTodaySchedules(all, "chief", "chiefMechanic").map((s) => s.id)).toEqual(["a", "b", "d"]);
  });

  test("uses the locally resolved work-order status when the cached schedule status is stale", () => {
    const staleUpcoming = schedule("a", "UPCOMING", "2026-12-01T00:00:00.000Z", {
      dueDate: "2026-12-01",
    });
    const resolvedStatuses = new Map([["a", "Overdue"]]);
    const today = vmmsTodaySchedules([staleUpcoming], "me", "mechanic", resolvedStatuses);

    expect(today).toHaveLength(1);
    expect(today[0].status).toBe("OVERDUE");
    expect(buildTodayRows([], today)[0]).toMatchObject({ system: "VMMS", band: 0, at: "2026-12-01" });
  });

  test("late repairs, OVERDUE, due repairs, DUE, then in progress; earliest first within each", () => {
    const rows = buildTodayRows(
      [
        repair("r-progress", "inProgress", "2026-12-01T00:00:00.000Z"),
        repair("r-due", "dueToday", "2026-12-03T10:00:00.000Z"),
        repair("r-late-2", "late", "2026-12-02T00:00:00.000Z"),
        repair("r-late-1", "late", "2026-11-30T00:00:00.000Z"),
      ],
      [schedule("w-due", "DUE", "2026-12-03T08:00:00.000Z"), schedule("w-over", "OVERDUE", "2026-11-20T00:00:00.000Z")],
    );
    expect(rows.map((row) => row.key)).toEqual([
      "VRMS:r-late-1",
      "VRMS:r-late-2",
      "VMMS:w-over",
      "VRMS:r-due",
      "VMMS:w-due",
      "VRMS:r-progress",
    ]);
  });

  test("the Offline pill", () => {
    const now = new Date("2026-12-03T10:00:00.000Z");
    expect(syncPill("offline", "2026-12-03T09:15:00.000Z", now)).toEqual({ offline: true, lastSynced: "Last synced 45 min ago" });
    expect(syncPill("online", null, now)).toEqual({ offline: false, lastSynced: null });
  });
});

function pref(type: string, group: NotificationPreference["group"], over: Partial<NotificationPreference> = {}): NotificationPreference {
  return {
    type,
    label: type,
    group,
    bell: true,
    bellLocked: "none",
    email: false,
    emailDefault: false,
    push: { value: true, default: true },
    customized: false,
    ...over,
  };
}

const view: NotificationPreferences = {
  emailAvailable: true,
  pushAvailable: true,
  hasPushDevice: true,
  types: [
    pref("ticket.sent_back", "Your work", { email: true }),
    pref("ticket.verified", "Verification", { push: { value: false, default: true }, customized: true }),
    pref("ticket.assigned", "Your work"),
  ],
};

describe("Repair notifications (AC-33, AC-34)", () => {
  test("summary leaves out what the server can't send", () => {
    expect(repairsSummary(view)).toBe("Push: 2 of 3 · Email: 1 of 3");
    expect(repairsSummary({ ...view, pushAvailable: false, emailAvailable: false })).toBe("Inbox: all");
    const allPush = { ...view, types: view.types.map((t) => ({ ...t, push: { value: true, default: true }, email: false })) };
    expect(repairsSummary(allPush)).toBe("Push: all · Email: off");
    expect(repairsSummary({ ...allPush, emailAvailable: false })).toBe("Push for every update");
  });

  test("marks turn amber when the phone blocks push, and hide what the server can't send", () => {
    expect(preferenceMarks(view.types[0], view, "blocked")).toEqual({ push: "blocked", inbox: "on", email: "on" });
    expect(preferenceMarks(view.types[1], { pushAvailable: false, emailAvailable: true }, "granted")).toEqual({
      push: "hidden",
      inbox: "on",
      email: "off",
    });
    expect(preferenceBanners(view, "blocked")).toEqual({ pushBlocked: true, showPush: true, showEmail: true });
  });

  test("the sheet steps through the types in the server's group order", () => {
    expect(sheetPosition(view.types, "ticket.assigned")).toEqual({
      label: "2 of 3 · Your work",
      previous: "ticket.sent_back",
      next: "ticket.verified",
    });
    expect(sheetPosition(view.types, "missing")).toBeNull();
  });

  test("Back to default and Reset clear stored choices, and their Undo stores them again", () => {
    expect(backToDefault(view.types[1])).toEqual({
      change: { type: "ticket.verified", bell: null, email: null, push: null },
      undo: { type: "ticket.verified", bell: true, email: false, push: false },
    });
    expect(resetAll(view.types).changes.map((c) => c.type)).toEqual(["ticket.verified"]);
  });
});

test("Today's pill says how late, or when it is due", () => {
  const now = new Date(2026, 11, 3, 12, 0);
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0).toISOString();
  expect(todayPill({ system: "VRMS", band: 0, at: at(1, 9) }, now)).toEqual({ text: "2 days late", tone: "late" });
  expect(todayPill({ system: "VRMS", band: 0, at: at(3, 9) }, now)).toEqual({ text: "3 h late", tone: "late" });
  expect(todayPill({ system: "VMMS", band: 1, at: at(3, 0) }, now)).toEqual({ text: "Today", tone: "soon" });
  expect(todayPill({ system: "VRMS", band: 2, at: null }, now)).toBeNull();
  // A work order is late by Manila days: due 19 Dec is "1 day late" from 00:30 on 20 Dec, never "16 h late"
  const manila = (iso: string) => new Date(iso);
  expect(todayPill({ system: "VMMS", band: 0, at: "2026-12-19" }, manila("2026-12-19T16:30:00Z"))).toEqual({ text: "1 day late", tone: "late" });
  expect(todayPill({ system: "VMMS", band: 0, at: "2026-12-19" }, manila("2026-12-21T02:00:00Z"))).toEqual({ text: "2 days late", tone: "late" });
  expect(todayPill({ system: "VMMS", band: 0, at: "2026-12-19" }, manila("2026-12-19T15:00:00Z"))).toEqual({ text: "Late", tone: "late" });
});

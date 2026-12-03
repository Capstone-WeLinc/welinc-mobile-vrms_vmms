import type { MaintenanceSchedule } from "../database/tables";

// VRMS spec 0035 child 0002, AC-35 (D3): the Dashboard's Today list across both systems.
// Repairs rows come from the Repairs cache through vrms/** (VrmsTodaySource); Maintenance rows
// from VMMS's own cache, matched by VMMS's Dashboard rule. Late first, then due today, then
// repairs in progress; within each, the earliest date first.

/** A repair the Repairs cache puts on Today (repairs implements the source in vrms/**). */
export type VrmsTodayItem = {
  ticketId: string;
  plate: string;
  issue: string;
  /** Sent back is shown as late or due by its date, with its own label. */
  state: "late" | "dueToday" | "inProgress";
  sentBack: boolean;
  dueAt: string | null;
};

/** The chief's one summary row ("3 to check, 1 transfer"), opening To check; null when nothing waits. */
export type VrmsTodayChief = { toCheck: number; transfers: number } | null;

/** What the Dashboard needs from vrms/**: `useVrmsToday(userId, enabled)`. */
export type VrmsTodaySource = {
  items: VrmsTodayItem[];
  chief: VrmsTodayChief;
  /** Repairs failed to load: the Dashboard keeps VMMS's part and shows a Repairs line with Retry. */
  error: string | null;
  retry: () => void;
};

export type TodayRow =
  | { system: "VRMS"; key: string; band: TodayBand; at: string | null; item: VrmsTodayItem }
  | { system: "VMMS"; key: string; band: TodayBand; at: string | null; schedule: MaintenanceSchedule };

/** 0 late, 1 due today, 2 in progress. */
export type TodayBand = 0 | 1 | 2;

export type VmmsAccessRole = "chiefMechanic" | "mechanic";

/** VMMS's Dashboard rule plus AC-35's filter: OVERDUE or DUE, not deleted, and yours. */
export function vmmsTodaySchedules(schedules: MaintenanceSchedule[], userId: string, role: VmmsAccessRole): MaintenanceSchedule[] {
  return schedules.filter(
    (schedule) =>
      (schedule.status === "OVERDUE" || schedule.status === "DUE") &&
      schedule.deletedAt === null &&
      (role === "chiefMechanic" ? schedule.chiefMechanicId === userId : schedule.assignedMechanicId === userId),
  );
}

function time(iso: string | null): number {
  if (!iso) return Number.POSITIVE_INFINITY;
  const at = Date.parse(iso);
  return Number.isNaN(at) ? Number.POSITIVE_INFINITY : at;
}

const VRMS_BAND: Record<VrmsTodayItem["state"], TodayBand> = { late: 0, dueToday: 1, inProgress: 2 };

/**
 * The Today rows in order. Within a band repairs come before work orders (late repairs, then
 * OVERDUE work orders; repairs due today, then DUE ones), then the earliest `dueAt` or `startDate`.
 */
export function buildTodayRows(vrms: VrmsTodayItem[], vmms: MaintenanceSchedule[]): TodayRow[] {
  const rows: TodayRow[] = [
    ...vrms.map((item) => ({
      system: "VRMS" as const,
      key: `VRMS:${item.ticketId}`,
      band: VRMS_BAND[item.state],
      at: item.dueAt,
      item,
    })),
    ...vmms.map((schedule) => ({
      system: "VMMS" as const,
      key: `VMMS:${schedule.id}`,
      band: (schedule.status === "OVERDUE" ? 0 : 1) as TodayBand,
      at: schedule.startDate,
      schedule,
    })),
  ];
  const systemOrder = (row: TodayRow) => (row.system === "VRMS" ? 0 : 1);
  return rows.sort(
    (a, b) =>
      a.band - b.band ||
      systemOrder(a) - systemOrder(b) ||
      time(a.at) - time(b.at) ||
      (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
}

/** "3 to check, 1 transfer"; null when nothing waits. */
export function chiefSummary(chief: VrmsTodayChief): string | null {
  if (!chief || (chief.toCheck === 0 && chief.transfers === 0)) return null;
  const parts: string[] = [];
  if (chief.toCheck > 0) parts.push(`${chief.toCheck} to check`);
  if (chief.transfers > 0) parts.push(`${chief.transfers} ${chief.transfers === 1 ? "transfer" : "transfers"}`);
  return parts.join(", ");
}

/** The Offline pill and the "Last synced" line that replace VMMS's sync box. */
export function syncPill(
  state: "starting" | "online" | "offline" | "error",
  lastSync: string | null,
  now: Date,
): { offline: boolean; lastSynced: string | null } {
  return { offline: state === "offline" || state === "error", lastSynced: lastSync ? lastSyncedText(lastSync, now) : null };
}

function lastSyncedText(iso: string, now: Date): string | null {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  const minutes = Math.floor((now.getTime() - at) / 60_000);
  if (minutes < 1) return "Last synced just now";
  if (minutes < 60) return `Last synced ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Last synced ${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `Last synced ${days} ${days === 1 ? "day" : "days"} ago`;
}

/** The row's second line: "2 days late" (shown red), "Due 17:00", "Due 5 Dec" or "In progress". */
export function todayWhen(band: TodayBand, at: string | null, now: Date): { text: string; late: boolean } {
  const due = at ? new Date(at) : null;
  if (band === 0 && due && !Number.isNaN(due.getTime())) {
    const hours = Math.floor((now.getTime() - due.getTime()) / 3_600_000);
    if (hours < 24) return { text: hours < 1 ? "Just late" : `${hours} h late`, late: true };
    const days = Math.floor(hours / 24);
    return { text: `${days} ${days === 1 ? "day" : "days"} late`, late: true };
  }
  if (band === 0) return { text: "Late", late: true };
  if (band === 1 && due) return { text: `Due ${due.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`, late: false };
  if (band === 1) return { text: "Due today", late: false };
  if (due) return { text: `In progress · due ${due.toLocaleDateString([], { day: "numeric", month: "short" })}`, late: false };
  return { text: "In progress", late: false };
}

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

/** What waits for the chief (jobs to check, transfers to decide); null when nothing does. */
export type VrmsTodayChief = { toCheck: number; transfers: number } | null;

/** What the Dashboard needs from vrms/**: `useVrmsToday(userId, enabled)`. */
export type VrmsTodaySource = {
  items: VrmsTodayItem[];
  chief: VrmsTodayChief;
  /** Repairs failed to load: the Dashboard keeps VMMS's part and shows a Repairs line with Retry. */
  error: string | null;
  /** Only the chief's To check part failed: one line with Retry in its place, the rest stays. */
  chiefError?: string | null;
  retry: () => void;
};

export type TodayRow =
  | { system: "VRMS"; key: string; band: TodayBand; at: string | null; item: VrmsTodayItem }
  | { system: "VMMS"; key: string; band: TodayBand; at: string | null; schedule: MaintenanceSchedule };

/** 0 late, 1 due today, 2 in progress. */
export type TodayBand = 0 | 1 | 2;

export type VmmsAccessRole = "chiefMechanic" | "mechanic";

/** VMMS's Dashboard rule plus AC-35's filter: OVERDUE or DUE, not deleted, and yours. */
export function vmmsTodaySchedules(
  schedules: MaintenanceSchedule[],
  userId: string,
  role: VmmsAccessRole,
  resolvedWorkOrderStatuses: ReadonlyMap<string, string> = new Map(),
): MaintenanceSchedule[] {
  return schedules
    .filter((schedule) => {
      const status = resolvedWorkOrderStatuses.get(schedule.id)?.toUpperCase() ?? schedule.status;
      return (status === "OVERDUE" || status === "DUE") &&
        schedule.deletedAt === null &&
        (role === "chiefMechanic" ? schedule.chiefMechanicId === userId : schedule.assignedMechanicId === userId);
    })
    .map((schedule) => {
      const status = resolvedWorkOrderStatuses.get(schedule.id)?.toUpperCase();
      return status && status !== schedule.status
        ? { ...schedule, status: status as MaintenanceSchedule["status"] }
        : schedule;
    });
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
      at: schedule.dueDate ?? schedule.startDate,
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

/** The Manila calendar day of an instant, as YYYY-MM-DD. */
function manilaDay(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** The row's right side: "2 days late" in red, "17:00" or "Today" in amber; nothing for work in progress. */
export function todayPill(row: Pick<TodayRow, "system" | "band" | "at">, now: Date): { text: string; tone: "late" | "soon" } | null {
  const due = row.at ? new Date(row.at) : null;
  const valid = due !== null && !Number.isNaN(due.getTime());
  if (row.band === 0) {
    // A work order is due on a calendar day: late by Manila days, as the Maintenance list counts
    if (row.system === "VMMS" && row.at && /^\d{4}-\d{2}-\d{2}/.test(row.at)) {
      const days = Math.round((Date.parse(manilaDay(now)) - Date.parse(row.at.slice(0, 10))) / 86_400_000);
      if (days < 1) return { text: "Late", tone: "late" };
      return { text: `${days} ${days === 1 ? "day" : "days"} late`, tone: "late" };
    }
    if (!valid) return { text: "Late", tone: "late" };
    const hours = Math.floor((now.getTime() - due.getTime()) / 3_600_000);
    if (hours < 1) return { text: "Late", tone: "late" };
    if (hours < 24) return { text: `${hours} h late`, tone: "late" };
    const days = Math.floor(hours / 24);
    return { text: `${days} ${days === 1 ? "day" : "days"} late`, tone: "late" };
  }
  if (row.band === 2) return null;
  // A work order is due on a day, a repair at a time
  if (row.system === "VMMS" || !valid) return { text: "Today", tone: "soon" };
  return { text: due.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), tone: "soon" };
}

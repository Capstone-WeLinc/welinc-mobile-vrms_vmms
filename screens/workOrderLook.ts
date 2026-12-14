import type { DuePill } from "../vrms/logic/myTickets";
import { ui } from "../vrms/ui/tokens";
import type { WorkOrder, WorkOrderStatus } from "./workOrderModel";

// Keep VMMS work-order labels in sentence case and use the same semantic status palette in the
// list and detail views. Text remains present so status meaning does not depend on color alone.

const STATUS_TEXT: Record<WorkOrderStatus, string> = {
  Upcoming: "Upcoming",
  Due: "Due",
  "In Progress": "In progress",
  "For Verification": "For verification",
  Overdue: "Overdue",
  Completed: "Completed",
  Cancelled: "Cancelled",
  Done: "Done, waiting for the chief",
  Rejected: "Sent back",
  Returned: "Sent back",
  "For Repair": "Sent to repair",
};

export function statusText(status: WorkOrderStatus): string {
  return STATUS_TEXT[status] ?? status;
}

/** The workflow status can be the legacy "Returned" label for an active repair referral. */
export function displayedWorkOrderStatus(
  order: Pick<WorkOrder, "status" | "approvalStatus">,
): WorkOrderStatus {
  return order.approvalStatus === "For Repair" ? "For Repair" : order.status;
}

export function workOrderStatusColors(status: WorkOrderStatus) {
  switch (status) {
    case "Overdue":
      return { backgroundColor: ui.statusErrorBg, color: ui.statusErrorFg };
    case "In Progress":
    case "Done":
    case "For Verification":
      return { backgroundColor: ui.statusInfoBg, color: ui.statusInfoFg };
    case "Due":
      return { backgroundColor: ui.soonBg, color: ui.soonFg };
    case "Completed":
      return { backgroundColor: ui.okBg, color: ui.ok };
    case "Rejected":
    case "Returned":
      return { backgroundColor: ui.statusErrorBg, color: ui.statusErrorFg };
    case "For Repair":
      return { backgroundColor: ui.statusCautionBg, color: ui.statusCautionFg };
    case "Upcoming":
    case "Cancelled":
      return { backgroundColor: ui.soft, color: ui.body };
  }
  return { backgroundColor: ui.soft, color: ui.body };
}

/** Only High gets a tag, as on a repair ticket (Medium and Low carry none). */
export function priorityTag(priority: WorkOrder["priority"]): "High" | null {
  return priority === "HIGH" ? "High" : null;
}

/** The one right side cue: red when overdue, amber when due or sent back. */
export function workOrderCue(order: Pick<WorkOrder, "status">): DuePill | null {
  if (order.status === "Overdue") return { tone: "late", text: "Overdue" };
  if (order.status === "Due") return { tone: "soon", text: "Due" };
  if (order.status === "Rejected" || order.status === "Returned") return { tone: "soon", text: "Sent back" };
  return null;
}

export const WORK_ORDER_TRACKER = ["To start", "In progress", "Chief review", "Completed"] as const;

export type WorkOrderTrack = { kind: "path"; current: number } | { kind: "off"; label: string };

/** Where the work order is on its path (the tracker under the plate). */
export function workOrderTrack(order: Pick<WorkOrder, "status" | "mechanicSubmitted">): WorkOrderTrack {
  switch (order.status) {
    case "Cancelled":
      return { kind: "off", label: "Cancelled" };
    case "For Repair":
      return { kind: "off", label: "Sent to repair" };
    case "Returned":
      return { kind: "path", current: 1 };
    case "Completed":
      return { kind: "path", current: WORK_ORDER_TRACKER.length };
    case "Done":
    case "For Verification":
      return { kind: "path", current: 2 };
    case "In Progress":
      return { kind: "path", current: order.mechanicSubmitted ? 2 : 1 };
    default:
      return { kind: "path", current: 0 };
  }
}

/** Ticked over total checklist items (Checked and Changed count as done). */
export function checklistCount(order: Pick<WorkOrder, "executionItems">): { done: number; total: number } {
  const total = order.executionItems.length;
  const done = order.executionItems.filter((item) => item.status === "checked" || item.status === "changed").length;
  return { done, total };
}

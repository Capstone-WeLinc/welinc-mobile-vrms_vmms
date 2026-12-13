export const dashboardWorkOrderStatuses = [
  "Upcoming",
  "Due",
  "In Progress",
  "Overdue",
  "Awaiting Review",
  "Completed",
  "Returned",
  "For Repair",
] as const;

export type DashboardWorkOrderStatus =
  (typeof dashboardWorkOrderStatuses)[number];

export type DashboardWorkOrderFilter = {
  status: DashboardWorkOrderStatus;
  mechanicId: string | null;
  mechanicName: string | null;
};

export function wasInProgressBeforeOverdue(workOrderProgress?: string | null): boolean {
  if (!workOrderProgress) return false;
  try {
    const progress: unknown = JSON.parse(workOrderProgress);
    return (
      typeof progress === "object" &&
      progress !== null &&
      !Array.isArray(progress) &&
      "overdueFromStatus" in progress &&
      progress.overdueFromStatus === "IN_PROGRESS"
    );
  } catch {
    return false;
  }
}

export function isForRepairWorkOrder(order: {
  status: string;
  approvalStatus?: string;
}): boolean {
  // VMMS keeps the compatibility workflow status as Returned for a mechanic
  // after a repair referral, while the authoritative decision remains For Repair.
  return order.status === "For Repair" || order.approvalStatus === "For Repair";
}

export function matchesWorkOrderDashboardFilter(
  order: {
    status: string;
    approvalStatus?: string;
    mechanicSubmitted: boolean;
    assignedMechanicId: string | null;
    workOrderProgress?: string | null;
  },
  statusFilter: string | null,
  mechanicFilterId: string | null,
): boolean {
  if (mechanicFilterId && order.assignedMechanicId !== mechanicFilterId) {
    return false;
  }

  if (!statusFilter) return true;

  switch (statusFilter) {
    case "Upcoming":
      return (
        ![
          "Completed",
          "Rejected",
          "Returned",
          "Done",
          "For Verification",
          "Due",
          "In Progress",
          "Overdue",
          "Cancelled",
        ].includes(order.status) &&
        !order.mechanicSubmitted
      );
    case "In Progress":
      return (
        order.status === statusFilter ||
        (order.status === "Overdue" &&
          wasInProgressBeforeOverdue(order.workOrderProgress))
      );
    case "In-progress":
      return order.status === "In Progress";
    case "Due":
    case "Overdue":
    case "Completed":
      return order.status === statusFilter;
    case "Done":
    case "Awaiting Review":
      return (
        !["Completed", "Rejected", "Returned", "For Repair"].includes(order.status) &&
        (order.status === "Done" ||
          order.status === "For Verification" ||
          order.mechanicSubmitted)
      );
    case "Returned":
      return (
        order.status === "Rejected" ||
        (order.status === "Returned" && !isForRepairWorkOrder(order))
      );
    case "For Repair":
      return isForRepairWorkOrder(order);
    default:
      return order.status === statusFilter;
  }
}

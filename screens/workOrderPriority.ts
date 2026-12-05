export type PrioritizedWorkOrder = {
  id: string;
  number: string;
  status: string;
  priority: "HIGH" | "MEDIUM" | "LOW";
  startDate: string | null;
  createdAtTimestamp: number;
  scheduleTriggerType?: "TIME" | "ODOMETER" | "MANUAL" | null;
  scheduleDueAt?: string | null;
  scheduleDueOdometer?: number | null;
};

const priorityRank: Record<PrioritizedWorkOrder["priority"], number> = {
  HIGH: 0,
  MEDIUM: 1,
  LOW: 2,
};

function dateRank(value: string | null): number {
  if (!value) return Number.POSITIVE_INFINITY;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : Number.POSITIVE_INFINITY;
}

function timestampRank(value: number): number {
  return Number.isFinite(value) && value > 0
    ? value
    : Number.POSITIVE_INFINITY;
}

function compareNumbers(left: number, right: number): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function sortWorkOrdersForQueue<T extends PrioritizedWorkOrder>(
  workOrders: readonly T[],
  allStatuses = false,
): T[] {
  const sorted = [...workOrders].sort((left, right) =>
    Number(right.status === "Overdue") - Number(left.status === "Overdue") ||
    priorityRank[left.priority] - priorityRank[right.priority] ||
    compareNumbers(dateRank(left.startDate), dateRank(right.startDate)) ||
    compareNumbers(
      timestampRank(left.createdAtTimestamp),
      timestampRank(right.createdAtTimestamp),
    ) ||
    left.number.localeCompare(right.number, undefined, { numeric: true }) ||
    left.id.localeCompare(right.id),
  );

  // Time and odometer targets use different units, so sort each type in the slots
  // it already occupies. This keeps them interleaved without privileging a type.
  const statusGroups: (string | null)[] = allStatuses
    ? [null]
    : [...new Set(sorted.map((workOrder) => workOrder.status))];
  for (const status of statusGroups) {
    for (const triggerType of ["TIME", "ODOMETER"] as const) {
      const positions = sorted.flatMap((workOrder, index) =>
        (status === null || workOrder.status === status) &&
          workOrder.scheduleTriggerType === triggerType
          ? [index]
          : [],
      );
      const byDue = positions
        .map((index) => sorted[index]!)
        .sort((left, right) => {
          const priorityOrder =
            priorityRank[left.priority] - priorityRank[right.priority];
          const dueOrder = triggerType === "TIME"
            ? compareNewestDate(left.scheduleDueAt, right.scheduleDueAt)
            : compareNewestNumber(left.scheduleDueOdometer, right.scheduleDueOdometer);
          return priorityOrder || dueOrder ||
            timestampRank(left.createdAtTimestamp) - timestampRank(right.createdAtTimestamp) ||
            left.number.localeCompare(right.number, undefined, { numeric: true }) ||
            left.id.localeCompare(right.id);
        });

      positions.forEach((position, index) => {
        sorted[position] = byDue[index]!;
      });
    }
  }

  return sorted;
}

function compareNewestDate(left: string | null | undefined, right: string | null | undefined): number {
  const leftValue = left ? Date.parse(left) : Number.NaN;
  const rightValue = right ? Date.parse(right) : Number.NaN;
  return compareNumbers(
    Number.isFinite(rightValue) ? rightValue : Number.NEGATIVE_INFINITY,
    Number.isFinite(leftValue) ? leftValue : Number.NEGATIVE_INFINITY,
  );
}

function compareNewestNumber(left: number | null | undefined, right: number | null | undefined): number {
  const leftValue = Number.isFinite(left) ? left! : Number.NEGATIVE_INFINITY;
  const rightValue = Number.isFinite(right) ? right! : Number.NEGATIVE_INFINITY;
  return compareNumbers(rightValue, leftValue);
}

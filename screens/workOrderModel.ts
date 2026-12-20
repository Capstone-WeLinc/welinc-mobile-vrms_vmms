// The VMMS work order model and its local cache loader, shared by the Maintenance list
// (WorkOrderScreen) and the work order screen (WorkOrderDetailScreen). Moved out of
// WorkOrderScreen unchanged so both screens read the same shape (VRMS spec 0035 child 0002, row 76).
import {
  normalizePartDetailEntries,
  calculatePartLineTotal,
  type PartDetailEntry,
} from "./workOrderSubmission";
import { getPersistedWorkOrderNumber } from "./workOrderId";
import { submittedReviewState } from "./workOrderReview";
import { formatWorkOrderDate as formatReadableDate } from "../services/workOrderDates";
import { getAutomaticInspectionRemark, type InspectionRemark } from "./inspectionRemark";
import type { MobileRepairReferral } from "../services/AuthService";
import { getDatabase } from "../database/database";
import { ChecklistRepository } from "../repositories/ChecklistRepository";
import { MaintenanceRepository } from "../repositories/MaintenanceRepository";
import { VehicleRepository } from "../repositories/VehicleRepository";
import { VehicleStatus, type ChecklistItem, type MaintenanceSchedule } from "../database/tables";

export type WorkOrderStatus =
  | "Upcoming"
  | "Due"
  | "In Progress"
  | "For Verification"
  | "Overdue"
  | "Completed"
  | "Cancelled"
  | "Done"
  | "Rejected"
  | "For Repair"
  | "Returned";

function resolveWorkOrderStatus(
  schedule: MaintenanceSchedule,
  progressStatus: WorkOrderStatus | undefined,
  currentVehicleOdometer?: number | null,
): WorkOrderStatus {
  const scheduleStatus = schedule.status;
  if (scheduleStatus === "CANCELLED") return "Cancelled";
  if (scheduleStatus === "COMPLETED") return "Completed";
  // Overdue is a distinct schedule status, including orders that were already
  // in progress when the due date or odometer threshold passed. The web client
  // also presents the canonical schedule status in this case.
  if (scheduleStatus === "OVERDUE") return "Overdue";

  // Saved workflow progress prevents a started or reviewed job from appearing
  // Upcoming just because a stale schedule status has not caught up yet.
  if (
    progressStatus &&
    ["In Progress", "For Verification", "Done", "Rejected", "Returned", "For Repair"].includes(progressStatus)
  ) {
    return progressStatus;
  }

  if (
    schedule.triggerType === "ODOMETER" &&
    currentVehicleOdometer != null &&
    scheduleDueOdometerForSorting(schedule) != null
  ) {
    const dueOdometer = scheduleDueOdometerForSorting(schedule)!;
    const activationOdometer = dueOdometer - Math.max(0, schedule.bufferDistanceKm ?? 0);
    if (currentVehicleOdometer < activationOdometer) return "Upcoming";
    if (currentVehicleOdometer <= dueOdometer) return "Due";
    return "Overdue";
  }

  if (schedule.triggerType === "TIME" || schedule.triggerType === "MANUAL") {
    const dueDate = scheduleDueDateForSorting(schedule)?.slice(0, 10);
    if (dueDate && /^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
      const today = manilaToday();
      if (today < dueDate) return "Upcoming";
      if (today === dueDate) return "Due";
      return "Overdue";
    }
  }

  switch (scheduleStatus) {
    case "UPCOMING":
    case "PENDING":
      return "Upcoming";
    case "DUE":
      return "Due";
    case "IN_PROGRESS":
      return "In Progress";
    case "DONE":
      return "Done";
    default:
      return progressStatus ?? "Upcoming";
  }
}

function manilaToday(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}
export type StepKey = "details" | "execution" | "parts" | "inspection";
export type PdfExportModalState =
  | { status: "preparing" | "saving" | "cancelled" | "print" }
  | { status: "success" | "error"; message: string };

export const WORK_ORDER_PDF_DIRECTORY_KEY = "vmms.work-order-pdf-directory";

export type ExecutionItem = {
  id: string;
  label: string;
  status: "checked" | "changed" | "notChecked" | "pending";
  note: string;
  instruction: string;
  expectedResult: string;
  requiresNote: boolean;
  requiresPhoto: boolean;
  measurementLabel?: string | null;
  measurementUnit?: string | null;
  measurementMinimum?: number | null;
  measurementMaximum?: number | null;
  measurementValue?: string;
  measurementOutOfRange?: boolean;
};

export type InspectionItem = {
  id: string;
  label: string;
  status: "pass" | "fail" | "notChecked" | "pending";
  note: string;
};

export type InspectionReview = {
  outcome: "PASS" | "FAILED" | "NOT_CHECKED" | "REJECTED";
  items: {
    id: string;
    label: string;
    status: Exclude<InspectionItem["status"], "pending">;
    note: string;
  }[];
  remarks: string;
  actorId: string;
  reviewedAt: string;
};

export type ScheduleDetail = {
  label: string;
  value: string;
};

export type MaintenanceRepairHold = {
  state: "BLOCKED" | "READY_TO_RESUME";
  repairTickets: { id: string; number: string | null }[];
};

export type WorkOrder = {
  id: string;
  number: string;
  plate: string;
  vehicleStatus?: VehicleStatus | null;
  maintenanceRepairHold?: MaintenanceRepairHold | null;
  maintenanceType: string;
  maintenanceClass: "REPAIR" | "PREVENTIVE" | "";
  serviceOdometerReading: number | null;
  currentVehicleOdometer?: number | null;
  mechanic: string;
  assignedMechanicId: string | null;
  chiefMechanicId: string | null;
  dateCreated: string;
  createdAtTimestamp: number;
  startDate: string | null;
  scheduleTriggerType?: MaintenanceSchedule["triggerType"];
  scheduleDueAt?: string | null;
  scheduleOverdueAt?: string | null;
  scheduleDueOdometer?: number | null;
  status: WorkOrderStatus;
  priority: "HIGH" | "MEDIUM" | "LOW";
  partsCost: number | null;
  laborCost: number | null;
  totalCost: number | null;
  summary: string;
  details: string[];
  template: string;
  checklistTemplateId: string | null;
  scheduleDetails: ScheduleDetail[];
  executionItems: ExecutionItem[];
  partDetails: Record<string, PartDetailEntry>;
  inspectionItems: InspectionItem[];
  inspectionHistory: InspectionReview[];
  mechanicReturnedItemIds?: string[];
  maintenanceRemarks: string;
  chiefMechanic: string;
  inspectorRemarks: string;
  rejectionRemarks: string;
  inspectionResultsPending: number;
  approvalStatus: InspectionRemark;
  mechanicSubmitted: boolean;
  workOrderProgress: string | null;
  repairReferral: MobileRepairReferral | null;
};

function scheduleDueDateForSorting(schedule: MaintenanceSchedule): string | null {
  if (schedule.triggerType !== "TIME" && schedule.triggerType !== "MANUAL") return null;
  if (schedule.dueDate) return schedule.dueDate;
  if (schedule.triggerType === "MANUAL") return null;
  if (!schedule.startReferenceDate) return null;
  let dueAt = new Date(schedule.startReferenceDate);
  if (!Number.isFinite(dueAt.getTime())) return null;

  switch (schedule.intervalType) {
    case "DAILY": dueAt.setUTCDate(dueAt.getUTCDate() + 1); break;
    case "WEEKLY": dueAt.setUTCDate(dueAt.getUTCDate() + 7); break;
    case "MONTHLY": dueAt = addUtcMonths(dueAt, 1); break;
    case "QUARTERLY": dueAt = addUtcMonths(dueAt, 3); break;
    case "SEMI_ANNUALLY": dueAt = addUtcMonths(dueAt, 6); break;
    case "ANNUALLY": dueAt = addUtcMonths(dueAt, 12); break;
    default: return null;
  }

  return dueAt.toISOString().slice(0, 10);
}

function addUtcMonths(date: Date, months: number): Date {
  const day = date.getUTCDate();
  const result = new Date(date);
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

function scheduleDueOdometerForSorting(schedule: MaintenanceSchedule): number | null {
  if (schedule.triggerType !== "ODOMETER") return null;
  const reference = schedule.startingReferenceReadingKm ?? schedule.odometerReading;
  if (
    reference === null ||
    reference === undefined ||
    schedule.intervalKm === null ||
    schedule.intervalKm === undefined ||
    schedule.intervalKm <= 0
  ) return null;
  return reference + schedule.intervalKm;
}

export const calculateWorkOrderPartsCost = (
  order: Pick<WorkOrder, "executionItems" | "partDetails">,
) =>
  Math.round(
    order.executionItems
      .filter((item) => item.status === "changed")
      .reduce(
      (total, item) => total + calculatePartLineTotal(
        order.partDetails[item.id]?.quantity,
        order.partDetails[item.id]?.materialCost,
      ),
      0,
    ) * 100,
  ) / 100;

export const formatPeso = (value: number) =>
  new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);

export function isRepairReferralStatus(
  value: unknown,
): value is MobileRepairReferral["status"] {
  return (
    value === "QUEUED" ||
    value === "SENT" ||
    value === "FAILED" ||
    value === "ACCEPTED" ||
    value === "REJECTED" ||
    value === "CANCELLED"
  );
}

export function parseRepairReferralSnapshot(
  value: string | null | undefined,
): MobileRepairReferral | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const referral = parsed as Record<string, unknown>;
    if (
      typeof referral.id !== "string" ||
      !isRepairReferralStatus(referral.status)
    ) {
      return null;
    }
    const nullableText = (field: unknown) =>
      typeof field === "string" ? field : null;
    return {
      id: referral.id,
      status: referral.status,
      repairTicketId: nullableText(referral.repairTicketId),
      repairTicketNumber: nullableText(referral.repairTicketNumber),
      repairStatus: nullableText(referral.repairStatus),
      outsideShopName: nullableText(referral.outsideShopName),
      outcomeReason: nullableText(referral.outcomeReason),
      lastErrorCode: nullableText(referral.lastErrorCode),
      ...(typeof referral.createdAt === "string"
        ? { createdAt: referral.createdAt }
        : {}),
    };
  } catch {
    return null;
  }
}

export function repairReferralStatusLabel(
  status: MobileRepairReferral["status"],
): string {
  switch (status) {
    case "QUEUED":
      return "Waiting to send";
    case "SENT":
      return "Waiting for VRMS Admin";
    case "FAILED":
      return "Couldn't reach VRMS";
    case "ACCEPTED":
      return "Accepted by VRMS";
    case "REJECTED":
      return "Rejected by VRMS";
    case "CANCELLED":
      return "Cancelled by VRMS";
  }
}

export function repairReferralSubmissionMessage(
  referral: MobileRepairReferral | null | undefined,
): string {
  if (!referral) {
    return "The review was saved. Referral status will appear after the work order syncs.";
  }
  switch (referral.status) {
    case "QUEUED":
      return "The referral is queued for delivery. VMMMS will retry automatically.";
    case "SENT":
      return "The referral was delivered to VRMS and is waiting for their Admin to review it.";
    case "FAILED":
      return "VMMMS couldn't reach VRMS. Ask a VMMMS Admin to retry the referral.";
    case "ACCEPTED":
      return `VRMS accepted the referral${referral.repairTicketNumber ? ` as ${referral.repairTicketNumber}` : ""}.`;
    case "REJECTED":
      return `VRMS rejected the referral${referral.outcomeReason ? `: ${referral.outcomeReason}` : "."}`;
    case "CANCELLED":
      return `VRMS cancelled the referral${referral.outcomeReason ? `: ${referral.outcomeReason}` : "."}`;
  }
}

export function formatRepairStatus(status: string): string {
  return status
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function getApiErrorMessage(error: unknown, fallback: string): string {
  const response = typeof error === "object" && error !== null
    ? (error as { response?: { data?: { message?: unknown } } }).response
    : undefined;
  const message = response?.data?.message;
  if (Array.isArray(message)) {
    const messages = message.filter(
      (item): item is string => typeof item === "string",
    );
    if (messages.length) return messages.join("\n");
  }
  if (typeof message === "string" && message.trim()) return message;
  return error instanceof Error ? error.message : fallback;
}

export function formatManilaTimestamp(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("en-PH", { timeZone: "Asia/Manila" });
}

export type PersistedWorkOrderProgress = Omit<
  Pick<
    WorkOrder,
    | "executionItems"
    | "partDetails"
    | "inspectionItems"
    | "maintenanceRemarks"
    | "chiefMechanic"
    | "inspectorRemarks"
    | "rejectionRemarks"
    | "approvalStatus"
  >,
  "approvalStatus"
> & {
  inspectionHistory?: InspectionReview[];
  mechanicReturnedItemIds?: string[];
  mechanicReturned?: boolean;
  maintenanceClass?: "REPAIR" | "PREVENTIVE" | "";
  laborCost?: number | null;
  serviceOdometerReading?: number | null;
  mechanicSubmitted?: boolean;
  workflowStatus?: WorkOrderStatus | "Pending";
  overdueAt?: string;
  approvalStatus?: InspectionRemark | "Incomplete" | "Unverified Remarks";
  maintenanceRepairHold?: MaintenanceRepairHold | null;
};

function parseInspectionHistory(value: unknown): InspectionReview[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry): InspectionReview[] => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const review = entry as Record<string, unknown>;
    if (
      review.outcome !== "PASS" &&
      review.outcome !== "FAILED" &&
      review.outcome !== "NOT_CHECKED" &&
      review.outcome !== "REJECTED"
    ) return [];
    const items = Array.isArray(review.items)
      ? review.items.flatMap((rawItem) => {
          if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) return [];
          const item = rawItem as Record<string, unknown>;
          if (
            typeof item.id !== "string" ||
            typeof item.label !== "string" ||
            (item.status !== "pass" && item.status !== "fail" && item.status !== "notChecked")
          ) return [];
          const status: InspectionReview["items"][number]["status"] = item.status;
          return [{
            id: item.id,
            label: item.label,
            status,
            note: typeof item.note === "string" ? item.note : "",
          }];
        })
      : [];
    if (
      typeof review.remarks !== "string" ||
      typeof review.actorId !== "string" ||
      typeof review.reviewedAt !== "string"
    ) return [];
    return [{
      outcome: review.outcome,
      items,
      remarks: review.remarks,
      actorId: review.actorId,
      reviewedAt: review.reviewedAt,
    }];
  });
}

export const parseWorkOrderProgress = (
  value: string | null,
  executionItems: ExecutionItem[],
): Partial<WorkOrder> => {
  if (!value) return {};

  try {
    const parsed = JSON.parse(value) as Partial<PersistedWorkOrderProgress>;
    const inspectionHistory = parseInspectionHistory(parsed.inspectionHistory);
    const storedReturnedItemIds = Array.isArray(parsed.mechanicReturnedItemIds)
      ? parsed.mechanicReturnedItemIds.filter(
          (id): id is string => typeof id === "string",
        )
      : [];
    let returnedItemIds = Array.isArray(parsed.mechanicReturnedItemIds)
      ? storedReturnedItemIds
      : undefined;
    if (!returnedItemIds) {
      const latestReview = inspectionHistory[inspectionHistory.length - 1];
      if (parsed.workflowStatus === "Returned" && latestReview?.outcome === "NOT_CHECKED") {
        returnedItemIds = latestReview.items
          .filter((item) => item.status === "notChecked")
          .map((item) => item.id);
      } else if (
        (parsed.workflowStatus === "For Repair" || parsed.mechanicReturned === true) &&
        latestReview?.outcome === "FAILED"
      ) {
        returnedItemIds = latestReview.items
          .filter((item) => item.status === "fail")
          .map((item) => item.id);
      }
    }
    return {
      scheduleOverdueAt:
        typeof parsed.overdueAt === "string" ? parsed.overdueAt : null,
      executionItems: Array.isArray(parsed.executionItems)
        ? parsed.executionItems
        : executionItems,
      partDetails: normalizePartDetailEntries(parsed.partDetails),
      inspectionItems: Array.isArray(parsed.inspectionItems)
        ? parsed.inspectionItems
        : [],
      inspectionHistory,
      mechanicReturnedItemIds: returnedItemIds,
      maintenanceRemarks:
        typeof parsed.maintenanceRemarks === "string"
          ? parsed.maintenanceRemarks
          : "",
      maintenanceClass: parsed.maintenanceClass === "REPAIR" || parsed.maintenanceClass === "PREVENTIVE"
        ? parsed.maintenanceClass
        : "",
      serviceOdometerReading: typeof parsed.serviceOdometerReading === "number" && Number.isInteger(parsed.serviceOdometerReading)
        ? parsed.serviceOdometerReading
        : undefined,
      laborCost: typeof parsed.laborCost === "number" && Number.isFinite(parsed.laborCost)
        ? parsed.laborCost
        : undefined,
      chiefMechanic:
        typeof parsed.chiefMechanic === "string" ? parsed.chiefMechanic : "",
      inspectorRemarks:
        typeof parsed.inspectorRemarks === "string"
          ? parsed.inspectorRemarks
          : "",
      approvalStatus:
        parsed.approvalStatus === "Verified" ||
        parsed.approvalStatus === "Rejected" ||
        parsed.approvalStatus === "Incomplete" ||
        parsed.approvalStatus === "For Repair" ||
        parsed.approvalStatus === "Unverified" ||
        parsed.approvalStatus === "Unverified Remarks"
          ? parsed.approvalStatus === "Incomplete"
            ? "Rejected"
            : parsed.approvalStatus === "Unverified Remarks"
              ? "Unverified"
              : parsed.approvalStatus
          : "Unverified",
      rejectionRemarks:
        typeof parsed.rejectionRemarks === "string"
          ? parsed.rejectionRemarks
          : parsed.workflowStatus === "Rejected" && typeof parsed.inspectorRemarks === "string"
            ? parsed.inspectorRemarks
            : "",
      mechanicSubmitted: parsed.mechanicSubmitted === true,
      maintenanceRepairHold:
        parsed.maintenanceRepairHold &&
        (parsed.maintenanceRepairHold.state === "BLOCKED" ||
          parsed.maintenanceRepairHold.state === "READY_TO_RESUME")
          ? {
              state: parsed.maintenanceRepairHold.state,
              repairTickets: Array.isArray(parsed.maintenanceRepairHold.repairTickets)
                ? parsed.maintenanceRepairHold.repairTickets.flatMap((ticket) =>
                    ticket && typeof ticket.id === "string"
                      ? [{
                          id: ticket.id,
                          number: typeof ticket.number === "string" ? ticket.number : null,
                        }]
                      : [],
                  )
                : [],
            }
          : null,
      status: parsed.workflowStatus === "Pending"
        ? "Upcoming"
        : parsed.workflowStatus,
    };
  } catch {
    return {};
  }
};

export const formatDisplayValue = (
  value: string | number | null | undefined,
  field: "date" | "text" = "text",
): string => {
  if (value === null || value === undefined || value === "") {
    return "N/A";
  }

  if (field === "date") {
    return formatReadableDate(String(value));
  }

  if (typeof value === "number") {
    return String(value);
  }

  return String(value);
};

export const formatScheduleField = (
  field: keyof Pick<
    MaintenanceSchedule,
    | "id"
    | "vehicleId"
    | "title"
    | "createdAt"
    | "startDate"
    | "accountType"
    | "odometerReading"
    | "triggerType"
    | "intervalKm"
    | "bufferDistanceKm"
    | "startingReferenceReadingKm"
    | "startReferenceDate"
  >,
  value: MaintenanceSchedule[keyof MaintenanceSchedule],
): string => {
  if (field === "createdAt" || field === "startDate" || field === "startReferenceDate") {
    return formatDisplayValue(value as string | null | undefined, "date");
  }

  if (field === "accountType") {
    const accountTypeValue = value as string | null | undefined;
    if (!accountTypeValue) return "N/A";
    if (accountTypeValue === "IN_HOUSE") return "In-house";
    if (accountTypeValue === "OUTSOURCED") return "Outsourced";
    return String(accountTypeValue);
  }

  if (field === "triggerType") {
    const triggerValue = value as string | null | undefined;
    if (!triggerValue) return "N/A";
    if (triggerValue === "MANUAL") return "Manual";
    if (triggerValue === "ODOMETER") return "Odometer";
    if (triggerValue === "TIME") return "Time";
    return String(triggerValue);
  }

  if (value === null || value === undefined || value === "") {
    return "N/A";
  }

  return String(value);
};

export const createDefaultPartDetailEntry = (): PartDetailEntry => ({
  partsUsed: "",
  quantity: "",
  materialCost: "",
  attachments: [],
  attachmentName: "",
});

export const buildExecutionItems = (
  templateItems: ChecklistItem[],
): ExecutionItem[] => {
  if (templateItems.length === 0) {
    return [];
  }

  const seenItems = new Set<string>();
  return templateItems
    .slice()
    .sort((left, right) => (left.order ?? 0) - (right.order ?? 0))
    .filter((item) => {
      // Collapse exact duplicate imported rows while keeping rows with different guidance.
      const fingerprint = JSON.stringify([
        item.text.trim().toLocaleLowerCase(),
        item.instruction?.trim().toLocaleLowerCase() ?? "",
        item.expectedResult?.trim().toLocaleLowerCase() ?? "",
        Boolean(item.requiresNote),
        Boolean(item.requiresPhoto),
      ]);
      if (seenItems.has(fingerprint)) return false;
      seenItems.add(fingerprint);
      return true;
    })
    .map((item) => ({
      id: item.id,
      label: item.text,
      status: "pending",
      note: "",
      instruction: item.instruction ?? "",
      expectedResult: item.expectedResult ?? "",
      requiresNote: Boolean(item.requiresNote),
      requiresPhoto: Boolean(item.requiresPhoto),
      measurementLabel: item.measurementLabel ?? null,
      measurementUnit: item.measurementUnit ?? null,
      measurementMinimum: item.measurementMinimum == null ? null : Number(item.measurementMinimum),
      measurementMaximum: item.measurementMaximum == null ? null : Number(item.measurementMaximum),
      measurementValue: "",
    }));
};

export const reconcileExecutionItems = (
  assignedItems: ExecutionItem[],
  savedItems?: ExecutionItem[],
): ExecutionItem[] => {
  if (!savedItems) return assignedItems;
  const savedById = new Map(savedItems.map((item) => [item.id, item]));
  return assignedItems.map((item) => {
    const saved = savedById.get(item.id);
    if (!saved) return item;
    return {
      ...item,
      status:
        saved.status === "checked" || saved.status === "changed" ||
        saved.status === "notChecked" || saved.status === "pending"
          ? saved.status
          : "pending",
      note: typeof saved.note === "string" ? saved.note : "",
      measurementValue: typeof saved.measurementValue === "string" || typeof saved.measurementValue === "number"
        ? String(saved.measurementValue)
        : item.measurementValue ?? "",
      measurementOutOfRange: saved.measurementOutOfRange === true,
    };
  });
};

export const buildInspectionItems = (
  executionItems: ExecutionItem[],
): InspectionItem[] =>
  executionItems.map((item) => ({
    id: item.id,
    label: item.label,
    status: "pending",
    note: "",
  }));

export const reconcileInspectionItems = (
  executionItems: ExecutionItem[],
  savedItems?: InspectionItem[],
): InspectionItem[] => {
  if (!savedItems?.length) return buildInspectionItems(executionItems);
  const savedById = new Map(savedItems.map((item) => [item.id, item]));
  return executionItems.map((item) => {
    const saved = savedById.get(item.id);
    return {
      id: item.id,
      label: item.label,
      status:
        saved?.status === "pass" ||
        saved?.status === "fail" ||
        saved?.status === "notChecked"
          ? saved.status
          : "pending",
      note: typeof saved?.note === "string" ? saved.note : "",
    };
  });
};

export const resolveChecklistTemplate = async (
  checklistRepo: ChecklistRepository,
  templateId: string | null,
  fallbackName: string | null,
): Promise<{
  templateId: string | null;
  templateName: string;
  templateItems: ChecklistItem[];
}> => {
  const trimmedTemplateId = templateId?.trim() || null;

  if (trimmedTemplateId) {
    const checklistTemplate =
      await checklistRepo.getTemplateById(trimmedTemplateId);

    if (checklistTemplate) {
      return {
        templateId: trimmedTemplateId,
        templateName: checklistTemplate.type,
        templateItems:
          await checklistRepo.getItemsByTemplateId(trimmedTemplateId),
      };
    }
  }

  const trimmedFallbackName = fallbackName?.trim() || null;

  if (trimmedFallbackName) {
    const checklistTemplate =
      await checklistRepo.getTemplateByType(trimmedFallbackName);

    if (checklistTemplate) {
      return {
        templateId: checklistTemplate.id,
        templateName: checklistTemplate.type,
        templateItems: await checklistRepo.getItemsByTemplateId(
          checklistTemplate.id,
        ),
      };
    }
  }

  return {
    templateId: null,
    templateName: "No checklist template",
    templateItems: [],
  };
};

/** Every cached maintenance schedule as a work order (no network). */
export async function loadWorkOrdersFromCache(
  cachedSchedules?: MaintenanceSchedule[],
): Promise<WorkOrder[]> {
        const db = await getDatabase();
        const maintenanceRepo = new MaintenanceRepository(db);
        const checklistRepo = new ChecklistRepository(db);
        const vehicleRepo = new VehicleRepository(db);
        const schedules = cachedSchedules ?? await maintenanceRepo.getMaintenanceSchedules();
        const vehicles = await vehicleRepo.getVehicles();
        const vehiclesById = new Map(vehicles.map((vehicle) => [vehicle.id, vehicle]));
        const vehiclesByPlate = new Map(
          vehicles.map((vehicle) => [vehicle.plateNumber.trim().toUpperCase(), vehicle]),
        );

        return Promise.all(
          schedules.map(async (schedule) => {
            const resolvedTemplate = await resolveChecklistTemplate(
              checklistRepo,
              schedule.checklistTemplateId,
              schedule.checklistTemplateId ? schedule.title : null,
            );
            const vehicle =
              vehiclesById.get(schedule.vehicleId) ??
              vehiclesByPlate.get(schedule.vehicleId.trim().toUpperCase());
            const scheduleDueOdometer = scheduleDueOdometerForSorting(schedule);
            const scheduleDueAt = scheduleDueDateForSorting(schedule);

            const assignedExecutionItems: ExecutionItem[] = buildExecutionItems(
              resolvedTemplate.templateItems,
            );
            const savedProgress = parseWorkOrderProgress(
              schedule.workOrderProgress,
              assignedExecutionItems,
            );
            const returnedItemIds = Array.isArray(
              savedProgress.mechanicReturnedItemIds,
            )
              ? new Set(savedProgress.mechanicReturnedItemIds)
              : null;
            const executionItems = returnedItemIds
              ? assignedExecutionItems.filter((item) => returnedItemIds.has(item.id))
              : assignedExecutionItems;
            const savedExecutionItems = reconcileExecutionItems(
              executionItems,
              savedProgress.executionItems,
            ).map((item) =>
              returnedItemIds ? { ...item, status: "pending" as const, note: "" } : item,
            );
            const savedInspectionItems = returnedItemIds
              ? buildInspectionItems(savedExecutionItems)
              : reconcileInspectionItems(
                  savedExecutionItems,
                  savedProgress.inspectionItems,
                );
            const partDetails = executionItems.reduce<
              Record<string, PartDetailEntry>
            >(
              (accumulator, item) => ({
                ...accumulator,
                [item.id]: createDefaultPartDetailEntry(),
              }),
              {},
            );

            return {
              id: schedule.id,
              number: getPersistedWorkOrderNumber(schedule.workOrderNumber),
              plate: vehicle?.plateNumber ?? schedule.vehicleId,
              vehicleStatus: vehicle?.status ?? null,
              maintenanceType: schedule.title,
              // Only a failed chief inspection classifies this as a repair.
              maintenanceClass:
                getAutomaticInspectionRemark(savedInspectionItems) === "For Repair"
                  ? "REPAIR"
                  : "PREVENTIVE",
              serviceOdometerReading: savedProgress.serviceOdometerReading ??
                (vehicle && vehicle.odometer > 0 ? vehicle.odometer : null),
              currentVehicleOdometer: vehicle?.odometer ?? null,
              mechanic: schedule.assignedMechanic || "Unassigned",
              assignedMechanicId: schedule.assignedMechanicId,
              chiefMechanicId: schedule.chiefMechanicId,
              dateCreated: formatReadableDate(schedule.createdAt),
              createdAtTimestamp: Date.parse(schedule.createdAt) || 0,
              startDate: schedule.startDate,
              scheduleTriggerType: schedule.triggerType,
              scheduleDueAt,
              scheduleOverdueAt: savedProgress.scheduleOverdueAt ?? null,
              scheduleDueOdometer,
              status: resolveWorkOrderStatus(schedule, savedProgress.status, vehicle?.odometer),
              priority: schedule.priority ?? "MEDIUM",
              partsCost: schedule.partsCost,
              laborCost: savedProgress.laborCost ?? schedule.laborCost,
              totalCost: schedule.totalCost,
              summary: `${schedule.title} - ${schedule.intervalType || "As needed"}`,
              details: [],
              template: resolvedTemplate.templateName,
              checklistTemplateId: resolvedTemplate.templateId,
              scheduleDetails: [
                {
                  label: "Vehicle",
                  value: vehicle
                    ? `${vehicle.plateNumber}${vehicle.model ? ` · ${vehicle.model}` : ""}`
                    : "Vehicle details unavailable",
                },
                {
                  label: "Checklist template",
                  value: resolvedTemplate.templateName,
                },
                {
                  label: "Priority",
                  value: (schedule.priority ?? "MEDIUM").charAt(0) + (schedule.priority ?? "MEDIUM").slice(1).toLowerCase(),
                },
                {
                  label: "Created",
                  value: formatScheduleField("createdAt", schedule.createdAt),
                },
                {
                  label: "Started at",
                  value: schedule.startedAt
                    ? formatManilaTimestamp(schedule.startedAt)
                    : "Not started",
                },
                {
                  label: "Scheduled start",
                  value: formatScheduleField("startDate", schedule.startDate),
                },
                {
                  label: "Account type",
                  value: formatScheduleField(
                    "accountType",
                    schedule.accountType,
                  ),
                },
                {
                  label: "Due odometer (km)",
                  value: formatDisplayValue(scheduleDueOdometer),
                },
                ...(schedule.triggerType === "TIME"
                  ? [{ label: "Due date", value: formatDisplayValue(scheduleDueAt, "date") }]
                  : []),
                {
                  label: "Schedule trigger",
                  value: formatScheduleField(
                    "triggerType",
                    schedule.triggerType,
                  ),
                },
                {
                  label: "Starting reference reading (km)",
                  value: formatScheduleField(
                    "startingReferenceReadingKm",
                    schedule.startingReferenceReadingKm,
                  ),
                },
                {
                  label: "Start reference date",
                  value: formatScheduleField(
                    "startReferenceDate",
                    schedule.startReferenceDate,
                  ),
                },
              ],
              executionItems: savedExecutionItems,
              partDetails: returnedItemIds
                ? partDetails
                : {
                    ...partDetails,
                    ...normalizePartDetailEntries(savedProgress.partDetails),
                  },
              inspectionItems: savedInspectionItems,
              inspectionHistory: savedProgress.inspectionHistory ?? [],
              maintenanceRemarks: savedProgress.maintenanceRemarks ?? "",
              chiefMechanic: savedProgress.chiefMechanic ?? "",
              inspectorRemarks: savedProgress.inspectorRemarks ?? "",
              rejectionRemarks: savedProgress.rejectionRemarks ?? "",
              inspectionResultsPending: 0,
              // Inspection item states stay authoritative after a reviewer changes a decision.
              approvalStatus: getAutomaticInspectionRemark(savedInspectionItems),
              mechanicSubmitted:
                savedProgress.mechanicSubmitted ??
                savedProgress.status === "For Verification",
              workOrderProgress: schedule.workOrderProgress,
              repairReferral: parseRepairReferralSnapshot(schedule.repairReferral),
              ...submittedReviewState(schedule.status),
            };
          }),
        );
}

// The VMMS work order model and its local cache loader, shared by the Maintenance list
// (WorkOrderScreen) and the work order screen (WorkOrderDetailScreen). Moved out of
// WorkOrderScreen unchanged so both screens read the same shape (VRMS spec 0035 child 0002, row 76).
import {
  getChangedExecutionItems,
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
import type { ChecklistItem, MaintenanceSchedule } from "../database/tables";

export type WorkOrderStatus =
  | "Pending"
  | "Due"
  | "In Progress"
  | "For Verification"
  | "Overdue"
  | "Completed"
  | "Cancelled"
  | "Done"
  | "Rejected"
  | "For Repair";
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
};

export type InspectionItem = {
  id: string;
  label: string;
  status: "pass" | "fail" | "pending";
  note: string;
};

export type ScheduleDetail = {
  label: string;
  value: string;
};

export type WorkOrder = {
  id: string;
  number: string;
  plate: string;
  maintenanceType: string;
  maintenanceClass: "REPAIR" | "PREVENTIVE" | "";
  serviceOdometerReading: number | null;
  mechanic: string;
  assignedMechanicId: string | null;
  chiefMechanicId: string | null;
  dateCreated: string;
  createdAtTimestamp: number;
  startDate: string | null;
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

export const calculateWorkOrderPartsCost = (order: Pick<WorkOrder, "executionItems" | "partDetails">) =>
  Math.round(
    getChangedExecutionItems(order.executionItems).reduce(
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
      return "The referral is queued for delivery. VMMS will retry automatically.";
    case "SENT":
      return "The referral was delivered to VRMS and is waiting for their Admin to review it.";
    case "FAILED":
      return "VMMS couldn't reach VRMS. Ask a VMMS Admin to retry the referral.";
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
  maintenanceClass?: "REPAIR" | "PREVENTIVE" | "";
  laborCost?: number | null;
  serviceOdometerReading?: number | null;
  mechanicSubmitted?: boolean;
  workflowStatus?: WorkOrderStatus;
  approvalStatus?: InspectionRemark | "Incomplete" | "Unverified Remarks";
};

export const parseWorkOrderProgress = (
  value: string | null,
  executionItems: ExecutionItem[],
): Partial<WorkOrder> => {
  if (!value) return {};

  try {
    const parsed = JSON.parse(value) as Partial<PersistedWorkOrderProgress>;
    return {
      executionItems: Array.isArray(parsed.executionItems)
        ? parsed.executionItems
        : executionItems,
      partDetails: normalizePartDetailEntries(parsed.partDetails),
      inspectionItems: Array.isArray(parsed.inspectionItems)
        ? parsed.inspectionItems
        : [],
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
      status: parsed.workflowStatus,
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
    if (accountTypeValue === "IN_HOUSE") return "In House";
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

  return templateItems
    .slice()
    .sort((left, right) => (left.order ?? 0) - (right.order ?? 0))
    .map((item) => ({
      id: item.id,
      label: item.text,
      status: "pending",
      note: "",
      instruction: item.instruction ?? "",
      expectedResult: item.expectedResult ?? "",
      requiresNote: Boolean(item.requiresNote),
      requiresPhoto: Boolean(item.requiresPhoto),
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
        saved?.status === "pass" || saved?.status === "fail"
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

export const parseAiExecutionSections = (text: string) => {
  if (!text) return [];

  const lines = text.split(/\r?\n/);
  const result: { title: string; items: string[] }[] = [];
  let current: { title: string; items: string[] } | null = null;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    const isHeading =
      /^(?:\#+\s*|\*\*\d+[\.\)]|\d+[\.\)])\s*/.test(line) ||
      (line.endsWith(":") && line.length < 80 && !line.includes("•"));

    if (isHeading) {
      if (current && current.items.length > 0) {
        result.push(current);
      }
      const cleanTitle = line
        .replace(/^[#*\d\.\)\s]+/, "")
        .replace(/[:*]+$/, "")
        .trim();
      current = { title: cleanTitle || line, items: [] };
    } else if (current) {
      current.items.push(line.replace(/^[-*•]\s*/, ""));
    } else {
      current = {
        title: "Execution Advisory",
        items: [line.replace(/^[-*•]\s*/, "")],
      };
    }
  }

  if (current && current.items.length > 0) {
    result.push(current);
  }

  return result;
};


/** Every cached maintenance schedule as a work order (no network). */
export async function loadWorkOrdersFromCache(): Promise<WorkOrder[]> {
        const db = await getDatabase();
        const maintenanceRepo = new MaintenanceRepository(db);
        const checklistRepo = new ChecklistRepository(db);
        const vehicleRepo = new VehicleRepository(db);
        const schedules = await maintenanceRepo.getMaintenanceSchedules();
        const vehicles = await vehicleRepo.getVehicles();
        const vehiclesById = new Map(vehicles.map((vehicle) => [vehicle.id, vehicle]));

        return Promise.all(
          schedules.map(async (schedule) => {
            const resolvedTemplate = await resolveChecklistTemplate(
              checklistRepo,
              schedule.checklistTemplateId,
              schedule.checklistTemplateId ? schedule.title : null,
            );
            const vehicle = vehiclesById.get(schedule.vehicleId);

            const executionItems: ExecutionItem[] = buildExecutionItems(
              resolvedTemplate.templateItems,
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
            const savedProgress = parseWorkOrderProgress(
              schedule.workOrderProgress,
              executionItems,
            );
            const savedExecutionItems = reconcileExecutionItems(
              executionItems,
              savedProgress.executionItems,
            );
            const savedInspectionItems = reconcileInspectionItems(
              savedExecutionItems,
              savedProgress.inspectionItems,
            );

            return {
              id: schedule.id,
              number: getPersistedWorkOrderNumber(schedule.workOrderNumber),
              plate: vehicle?.plateNumber ?? schedule.vehicleId,
              maintenanceType: schedule.title,
              maintenanceClass: savedProgress.maintenanceClass ?? "",
              serviceOdometerReading: savedProgress.serviceOdometerReading ?? schedule.odometerReading,
              mechanic: schedule.assignedMechanic || "Unassigned",
              assignedMechanicId: schedule.assignedMechanicId,
              chiefMechanicId: schedule.chiefMechanicId,
              dateCreated: formatReadableDate(schedule.createdAt),
              createdAtTimestamp: Date.parse(schedule.createdAt) || 0,
              startDate: schedule.startDate,
              status: schedule.status === "PENDING"
                ? "Pending"
                : schedule.status === "DUE"
                  ? "Due"
                  : schedule.status === "OVERDUE"
                    ? "Overdue"
                    : schedule.status === "COMPLETED"
                      ? "Completed"
                      : schedule.status === "CANCELLED"
                        ? "Cancelled"
                        : savedProgress.status ?? "In Progress",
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
                  label: "Work Order No.",
                  value: getPersistedWorkOrderNumber(schedule.workOrderNumber),
                },
                {
                  label: "Vehicle",
                  value: vehicle
                    ? `${vehicle.plateNumber}${vehicle.model ? ` · ${vehicle.model}` : ""} (${schedule.vehicleId})`
                    : formatScheduleField("vehicleId", schedule.vehicleId),
                },
                {
                  label: "Checklist Template",
                  value: resolvedTemplate.templateName,
                },
                {
                  label: "Priority",
                  value: (schedule.priority ?? "MEDIUM").charAt(0) + (schedule.priority ?? "MEDIUM").slice(1).toLowerCase(),
                },
                {
                  label: "Date Created",
                  value: formatScheduleField("createdAt", schedule.createdAt),
                },
                {
                  label: "Scheduled Start Date",
                  value: formatScheduleField("startDate", schedule.startDate),
                },
                {
                  label: "Account Type",
                  value: formatScheduleField(
                    "accountType",
                    schedule.accountType,
                  ),
                },
                {
                  label: "Odometer Reading (km)",
                  value: formatScheduleField(
                    "odometerReading",
                    schedule.odometerReading,
                  ),
                },
                {
                  label: "Schedule Trigger",
                  value: formatScheduleField(
                    "triggerType",
                    schedule.triggerType,
                  ),
                },
                {
                  label: "Interval (km)",
                  value: formatScheduleField("intervalKm", schedule.intervalKm),
                },
                {
                  label: "Buffer Distance (km)",
                  value: formatScheduleField(
                    "bufferDistanceKm",
                    schedule.bufferDistanceKm,
                  ),
                },
                {
                  label: "Starting Reference Reading (km)",
                  value: formatScheduleField(
                    "startingReferenceReadingKm",
                    schedule.startingReferenceReadingKm,
                  ),
                },
                {
                  label: "Start Reference Date",
                  value: formatScheduleField(
                    "startReferenceDate",
                    schedule.startReferenceDate,
                  ),
                },
              ],
              executionItems: savedExecutionItems,
              partDetails: {
                ...partDetails,
                ...normalizePartDetailEntries(savedProgress.partDetails),
              },
              inspectionItems: savedInspectionItems,
              maintenanceRemarks: savedProgress.maintenanceRemarks ?? "",
              chiefMechanic: savedProgress.chiefMechanic ?? "",
              inspectorRemarks: savedProgress.inspectorRemarks ?? "",
              rejectionRemarks: savedProgress.rejectionRemarks ?? "",
              inspectionResultsPending: 0,
              approvalStatus:
                savedProgress.approvalStatus === "For Repair"
                  ? "For Repair"
                  : savedProgress.approvalStatus === "Rejected"
                    ? "Rejected"
                    : getAutomaticInspectionRemark(savedInspectionItems),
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

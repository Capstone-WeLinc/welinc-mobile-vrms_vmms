import { create as createAxios } from "axios";
import { API_BASE_URL, AuthService } from "./AuthService";
import { installMobileAuthRefresh } from "./mobileAuthRefresh";

export interface MaintenanceNotification {
  id: string;
  scheduleId?: string;
  kind:
    | "CREATED"
    | "DUE"
    | "OVERDUE"
    | "ODOMETER_BUFFER"
    | "FUEL_ANOMALY"
    | "ESCALATION"
    | "CRITICAL_ESCALATION"
    | "WORK_ORDER_REVIEW"
    | "SCHEDULE_EXTENSION"
    | "SCHEDULE_REVIEW"
    | "REPORT"
    | "VRMS_REFERRAL_ACCEPTED"
    | "VRMS_FUEL_REFERRAL_ACCEPTED"
    | "VRMS_REFERRAL_REJECTED"
    | "VRMS_REPAIR_COMPLETED_REVIEW"
    | "VRMS_REPAIR_CANCELLED_FOLLOWUP"
    | "BMS_ODOMETER_REVIEW"
    | "BMS_DEFECT_REVIEW"
    | "GENERAL";
  message: string;
  title: string;
  severity?: string;
  eventCode?: string | null;
  createdAt: string;
  readAt: string | null;
  source: "maintenance" | "general";
  category: "MAINTENANCE" | "FUEL" | "REPORT" | "INTEGRATION" | "GENERAL";
  actionTarget: { type: string; id: string | null } | null;
}

export interface NotificationInboxPage {
  items: MaintenanceNotification[];
  nextCursor: string | null;
  counts: { total: number; unread: number };
}

export interface VmmsNotificationPreferences {
  inApp: true;
  required: { email: true; push: true };
  delivery: { emailAvailable: boolean; pushDeviceRegistered: boolean };
  optional: {
    odometerReminder: { email: boolean; push: boolean };
    scheduledReport: { email: boolean; push: boolean };
    systemAnnouncement: { email: boolean; push: boolean };
  };
}

export type OptionalNotificationPreferenceKey =
  | "odometerReminderEmail"
  | "odometerReminderPush"
  | "scheduledReportEmail"
  | "scheduledReportPush"
  | "systemAnnouncementEmail"
  | "systemAnnouncementPush";

export interface FuelAnomalyApproval {
  id: string;
  status: string;
  severity: string;
  efficiency: number;
  rollingAverage: number;
  note: string | null;
  acknowledgedAt: string | null;
  vehicle: { plateNumber: string };
}

const api = createAxios({
  baseURL: API_BASE_URL,
  timeout: 15000,
  headers: {},
});
installMobileAuthRefresh(api, API_BASE_URL);
api.interceptors.request.use(async (config) => {
  const token = await new AuthService(API_BASE_URL).getAccessToken();
  if (!token) throw new Error("Please log in again.");
  config.headers.Authorization = `Bearer ${token}`;
  return config;
});

function notificationKind(item: {
  source: "general" | "maintenance";
  category: MaintenanceNotification["category"];
  title: string;
  severity?: string;
  eventCode?: string | null;
}): MaintenanceNotification["kind"] {
  const eventKinds: Record<string, MaintenanceNotification["kind"]> = {
    WORK_ORDER_SUBMITTED: "WORK_ORDER_REVIEW",
    WORK_ORDER_REVIEW_DECISION: "WORK_ORDER_REVIEW",
    MAINTENANCE_EXTENSION_REQUESTED: "SCHEDULE_EXTENSION",
    MAINTENANCE_EXTENSION_APPROVED: "SCHEDULE_EXTENSION",
    MAINTENANCE_EXTENSION_REJECTED: "SCHEDULE_EXTENSION",
    MAINTENANCE_CANCELLATION_REQUESTED: "SCHEDULE_REVIEW",
    MAINTENANCE_CANCELLATION_APPROVED: "SCHEDULE_REVIEW",
    MAINTENANCE_CANCELLATION_REJECTED: "SCHEDULE_REVIEW",
    MAINTENANCE_WORK_ORDER_CANCELLED: "SCHEDULE_REVIEW",
    MAINTENANCE_LOG_VOID_REQUESTED: "SCHEDULE_REVIEW",
    MAINTENANCE_LOG_VOID_APPROVED: "SCHEDULE_REVIEW",
    MAINTENANCE_LOG_VOID_REJECTED: "SCHEDULE_REVIEW",
    MAINTENANCE_LOG_UNLOCK_REQUESTED: "SCHEDULE_REVIEW",
    MAINTENANCE_LOG_UNLOCK_APPROVED: "SCHEDULE_REVIEW",
    MAINTENANCE_LOG_UNLOCK_REJECTED: "SCHEDULE_REVIEW",
    VRMS_REFERRAL_ACCEPTED: "VRMS_REFERRAL_ACCEPTED",
    VRMS_FUEL_REFERRAL_ACCEPTED: "VRMS_FUEL_REFERRAL_ACCEPTED",
    VRMS_REFERRAL_REJECTED: "VRMS_REFERRAL_REJECTED",
    VRMS_REPAIR_COMPLETED_REVIEW: "VRMS_REPAIR_COMPLETED_REVIEW",
    VRMS_REPAIR_CANCELLED_FOLLOWUP: "VRMS_REPAIR_CANCELLED_FOLLOWUP",
    BMS_ODOMETER_REVIEW: "BMS_ODOMETER_REVIEW",
    BMS_DEFECT_REVIEW: "BMS_DEFECT_REVIEW",
  };
  if (item.eventCode && eventKinds[item.eventCode]) return eventKinds[item.eventCode];
  if (item.severity?.toLowerCase() === "critical") return "CRITICAL_ESCALATION";
  if (item.eventCode === "MAINTENANCE_ESCALATION") return "ESCALATION";
  if (item.title === "Work order awaiting review") return "WORK_ORDER_REVIEW";
  if (item.source === "maintenance") {
    if (item.title === "New maintenance assignment") return "CREATED";
    if (item.title === "Maintenance overdue") return "OVERDUE";
    if (item.title === "Odometer reminder") return "ODOMETER_BUFFER";
    return "DUE";
  }
  if (item.category === "FUEL") return "FUEL_ANOMALY";
  if (item.title === "Critical maintenance escalation") return "CRITICAL_ESCALATION";
  if (item.category === "MAINTENANCE") return "GENERAL";
  if (item.category === "REPORT") return "REPORT";
  return "GENERAL";
}

export async function getNotifications(cursor?: string): Promise<NotificationInboxPage> {
  const response = await api.get<{
    items: {
      id: string;
      source: "general" | "maintenance";
      category: MaintenanceNotification["category"];
      eventCode?: string | null;
      title: string;
      message: string;
      severity?: string;
      isRead: boolean;
      createdAt: string;
      actionTarget: MaintenanceNotification["actionTarget"];
      scheduleId?: string;
    }[];
    nextCursor: string | null;
    counts: { total: number; unread: number };
  }>("/notifications/inbox", {
    params: { limit: 30, ...(cursor ? { cursor } : {}) },
  });
  return {
    ...response.data,
    items: response.data.items.map((item) => {
      return {
        ...item,
        kind: notificationKind(item),
        scheduleId:
          item.actionTarget?.type === "MAINTENANCE_SCHEDULE"
            ? item.actionTarget.id ?? undefined
            : item.scheduleId,
        readAt: item.isRead ? item.createdAt : null,
      };
    }),
  };
}

export async function markNotificationRead(
  id: string,
  source: MaintenanceNotification["source"],
): Promise<boolean> {
  const response = await api.patch<{ updated: number }>(
    `/notifications/inbox/${source}/${encodeURIComponent(id)}/read`,
  );
  return response.data.updated > 0;
}

export async function markAllNotificationsRead(): Promise<void> {
  await api.patch("/notifications/inbox/read-all");
}

export async function getVmmsNotificationPreferences(): Promise<VmmsNotificationPreferences> {
  const response = await api.get<VmmsNotificationPreferences>("/notifications/preferences");
  return response.data;
}

export async function updateVmmsNotificationPreferences(
  preference: Partial<Record<OptionalNotificationPreferenceKey, boolean>>,
): Promise<VmmsNotificationPreferences> {
  const response = await api.patch<VmmsNotificationPreferences>("/notifications/preferences", preference);
  return response.data;
}

export async function registerVmmsPushToken(expoToken: string, platform: "ios" | "android"): Promise<void> {
  await api.post("/notifications/push-devices", { expoToken, platform });
}

export async function unregisterVmmsPushToken(expoToken: string): Promise<void> {
  await api.delete("/notifications/push-devices", { data: { expoToken } });
}

export async function getFuelAnomalyApprovals(): Promise<FuelAnomalyApproval[]> {
  const response = await api.get<FuelAnomalyApproval[]>("/fuel/anomalies");
  return response.data;
}

export async function acknowledgeFuelAnomaly(id: string, remark?: string): Promise<void> {
  await api.post(`/fuel/anomalies/${encodeURIComponent(id)}/acknowledge`, { remark });
}

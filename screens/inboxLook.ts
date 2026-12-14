import {
  ArrowLeftRight,
  Ban,
  BellRing,
  CalendarClock,
  CircleCheck,
  ClipboardCheck,
  ClipboardList,
  Clock,
  FileText,
  Fuel,
  Gauge,
  TriangleAlert,
  Undo2,
  User,
  Wrench,
  type LucideIcon,
} from "lucide-react-native";

import type { MaintenanceNotification } from "../services/NotificationService";
import { ui } from "../vrms/ui/tokens";

// VRMS spec 0035 child 0002, AC-31 (I1c): the tinted event icon that starts every Inbox row.

export type EventLook = { icon: LucideIcon; bg: string; color: string };

const amber = { bg: ui.soonBg, color: ui.soonFg };
const red = { bg: ui.lateBg, color: ui.lateFg };
const navy = { bg: ui.navyTint, color: ui.navy };
const green = { bg: "#dcfce7", color: ui.ok };
const grey = { bg: ui.soft, color: ui.body };

const REPAIR_LOOKS: Record<string, EventLook> = {
  "ticket.assigned": { icon: User, ...navy },
  "ticket.unassigned": { icon: User, ...grey },
  "ticket.sent_back": { icon: Undo2, ...amber },
  "ticket.verify_requested": { icon: ClipboardCheck, ...navy },
  "ticket.override_verification": { icon: ClipboardCheck, ...navy },
  "ticket.verified": { icon: CircleCheck, ...green },
  "ticket.cancelled": { icon: Ban, ...grey },
  "ticket.due_changed": { icon: CalendarClock, ...grey },
  "ticket.due_soon": { icon: Clock, ...amber },
  "ticket.overdue": { icon: TriangleAlert, ...red },
  "transfer.requested": { icon: ArrowLeftRight, ...amber },
  "transfer.approved": { icon: ArrowLeftRight, ...green },
  "transfer.rejected": { icon: ArrowLeftRight, ...grey },
};

const MAINTENANCE_LOOKS: Record<MaintenanceNotification["kind"], EventLook> = {
  CREATED: { icon: ClipboardList, ...grey },
  DUE: { icon: Wrench, ...grey },
  OVERDUE: { icon: TriangleAlert, ...red },
  ODOMETER_BUFFER: { icon: Gauge, ...grey },
  FUEL_ANOMALY: { icon: Fuel, ...amber },
  ESCALATION: { icon: TriangleAlert, ...red },
  CRITICAL_ESCALATION: { icon: TriangleAlert, ...red },
  WORK_ORDER_REVIEW: { icon: ClipboardCheck, ...navy },
  SCHEDULE_EXTENSION: { icon: CalendarClock, ...amber },
  SCHEDULE_REVIEW: { icon: CalendarClock, ...navy },
  REPORT: { icon: FileText, ...grey },
  GENERAL: { icon: BellRing, ...grey },
  VRMS_REFERRAL_ACCEPTED: { icon: ArrowLeftRight, ...green },
  VRMS_FUEL_REFERRAL_ACCEPTED: { icon: Fuel, ...green },
  VRMS_REFERRAL_REJECTED: { icon: ArrowLeftRight, ...amber },
  VRMS_REPAIR_COMPLETED_REVIEW: { icon: ClipboardCheck, ...navy },
  VRMS_REPAIR_CANCELLED_FOLLOWUP: { icon: ArrowLeftRight, ...amber },
  BMS_ODOMETER_REVIEW: { icon: Gauge, ...navy },
  BMS_DEFECT_REVIEW: { icon: TriangleAlert, ...amber },
};

export const repairLook = (type: string): EventLook => REPAIR_LOOKS[type] ?? { icon: Wrench, ...grey };
export const maintenanceLook = (kind: MaintenanceNotification["kind"]): EventLook => MAINTENANCE_LOOKS[kind] ?? MAINTENANCE_LOOKS.GENERAL;

import type { OptionalNotificationPreferenceKey, VmmsNotificationPreferences } from "./NotificationService";

export type VmmsMobileRole = "MECHANIC" | "CHIEF_MECHANIC";

export type VmmsMobileNotificationEvent = {
  id: string;
  group: string;
  label: string;
  description: string;
  required: boolean;
  delivery?: "required" | "inApp";
  preference?: "odometerReminder" | "systemAnnouncement";
  emailKey?: OptionalNotificationPreferenceKey;
  pushKey?: OptionalNotificationPreferenceKey;
};

const sharedOptionalEvents: VmmsMobileNotificationEvent[] = [
  {
    id: "system-announcements",
    group: "System",
    label: "System announcements",
    description: "VMMS-wide notices when an announcement is published.",
    required: false,
    preference: "systemAnnouncement",
    emailKey: "systemAnnouncementEmail",
    pushKey: "systemAnnouncementPush",
  },
];

const odometerReminder: VmmsMobileNotificationEvent = {
  id: "odometer-reminders",
  group: "Your work",
  label: "Odometer reminders",
  description: "A vehicle enters the service-threshold buffer for a work order assigned to you.",
  required: false,
  preference: "odometerReminder",
  emailKey: "odometerReminderEmail",
  pushKey: "odometerReminderPush",
};

export function vmmsMobileNotificationEvents(role: VmmsMobileRole): VmmsMobileNotificationEvent[] {
  const roleEvents: VmmsMobileNotificationEvent[] = role === "MECHANIC"
    ? [
        {
          id: "maintenance-work-orders",
          group: "Your work",
          label: "Assigned work orders",
          description: "Assignment, due, overdue, and critical escalation alerts for work orders assigned to you.",
          required: true,
          delivery: "required",
        },
        odometerReminder,
        {
          id: "schedule-extension-updates",
          group: "Your work",
          label: "Schedule extension updates",
          description: "Extension decisions for requests you submitted, including the approved due date.",
          required: true,
          delivery: "required",
        },
        {
          id: "schedule-decisions",
          group: "Your work",
          label: "Cancellation notices",
          description: "When an assigned work order is cancelled after Operations review.",
          required: true,
          delivery: "inApp",
        },
        {
          id: "work-review-outcomes",
          group: "Your work",
          label: "Work review outcomes",
          description: "When the Chief Mechanic approves or returns work you submitted for review.",
          required: true,
          delivery: "inApp",
        },
        {
          id: "vrms-repair-events",
          group: "Repair handoffs",
          label: "Repair referral decisions",
          description: "Repair referral decisions and follow-up for work orders assigned to you.",
          required: true,
          delivery: "required",
        },
        ...sharedOptionalEvents,
      ]
    : [
        {
          id: "assigned-work-orders",
          group: "Your work",
          label: "Assigned work orders",
          description: "Assignment, due, overdue, and odometer-threshold alerts for work orders assigned to you.",
          required: true,
          delivery: "required",
        },
        odometerReminder,
        {
          id: "maintenance-escalations",
          group: "Your work",
          label: "Overdue escalations",
          description: "Day-one follow-up for your assigned work orders and critical escalation alerts at later stages.",
          required: true,
          delivery: "required",
        },
        {
          id: "schedule-extension-updates",
          group: "Your work",
          label: "Schedule extension updates",
          description: "Extension requests and decisions for work orders you supervise.",
          required: true,
          delivery: "required",
        },
        {
          id: "schedule-review-updates",
          group: "Your work",
          label: "Cancellation and log review updates",
          description: "Cancellation, completed-log void, and log-unlock requests and decisions affecting supervised work orders.",
          required: true,
          delivery: "inApp",
        },
        {
          id: "work-review-updates",
          group: "Your work",
          label: "Work review updates",
          description: "A mechanic submits work for your inspection or a review decision changes the assigned work order.",
          required: true,
          delivery: "inApp",
        },
        {
          id: "vrms-repair-events",
          group: "Repair handoffs",
          label: "Repair referral updates",
          description: "Accepted referrals and repair completion or cancellation follow-up for work orders assigned to you for review.",
          required: true,
          delivery: "required",
        },
        ...sharedOptionalEvents,
      ];
  return roleEvents;
}

export function vmmsMobileNotificationSummary(
  preferences: VmmsNotificationPreferences,
  role: VmmsMobileRole,
): string {
  const optional = vmmsMobileNotificationEvents(role).filter((event) => !event.required && event.preference);
  const channelCount = (channel: "email" | "push") => optional.filter((event) => preferences.optional[event.preference!][channel]).length;
  if (!optional.length) return "Inbox and required alerts are always on";
  const channels = [
    preferences.delivery.pushDeviceRegistered ? `Push ${channelCount("push")} of ${optional.length}` : null,
    preferences.delivery.emailAvailable ? `Email ${channelCount("email")} of ${optional.length}` : null,
  ].filter(Boolean);
  return channels.length ? channels.join(" · ") : "Inbox and required alerts are always on";
}

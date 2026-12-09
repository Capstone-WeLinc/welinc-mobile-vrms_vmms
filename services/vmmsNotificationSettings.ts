import type { OptionalNotificationPreferenceKey, VmmsNotificationPreferences } from "./NotificationService";

export type VmmsMobileRole = "MECHANIC" | "CHIEF_MECHANIC";

export type VmmsMobileNotificationEvent = {
  id: string;
  group: string;
  label: string;
  description: string;
  required: boolean;
  preference?: "odometerReminder" | "systemAnnouncement";
  emailKey?: OptionalNotificationPreferenceKey;
  pushKey?: OptionalNotificationPreferenceKey;
};

const announcement: VmmsMobileNotificationEvent = {
  id: "system-announcement",
  group: "VMMS updates",
  label: "System announcements",
  description: "Sent when an authorized publisher includes your account in the audience.",
  required: false,
  preference: "systemAnnouncement",
  emailKey: "systemAnnouncementEmail",
  pushKey: "systemAnnouncementPush",
};

export function vmmsMobileNotificationEvents(role: VmmsMobileRole): VmmsMobileNotificationEvent[] {
  const events: VmmsMobileNotificationEvent[] = role === "MECHANIC"
    ? [
        {
          id: "maintenance-work-orders",
          group: "Your work",
          label: "Assigned work orders",
          description: "Assignment, due, overdue, and escalation alerts for work orders assigned to you.",
          required: true,
        },
        {
          id: "odometer-reminders",
          group: "Your work",
          label: "Odometer reminders",
          description: "A vehicle enters the service threshold buffer for a work order assigned to you.",
          required: false,
          preference: "odometerReminder",
          emailKey: "odometerReminderEmail",
          pushKey: "odometerReminderPush",
        },
        {
          id: "vrms-repair-events",
          group: "Repair handoffs",
          label: "Referral rejection",
          description: "When VRMS rejects a repair referral for a work order assigned to you.",
          required: true,
        },
        announcement,
      ]
    : [
        {
          id: "maintenance-escalations",
          group: "Your work",
          label: "Maintenance escalations",
          description: "Overdue work-order alerts when you are included by its escalation stage policy.",
          required: true,
        },
        {
          id: "vrms-repair-events",
          group: "Repair handoffs",
          label: "Repair review updates",
          description: "Accepted referrals and repair completion or cancellation updates for work orders assigned to you for review.",
          required: true,
        },
        announcement,
      ];
  return events;
}

export function vmmsMobileNotificationSummary(
  preferences: VmmsNotificationPreferences,
  role: VmmsMobileRole,
): string {
  const optional = vmmsMobileNotificationEvents(role).filter((event) => !event.required && event.preference);
  const channelCount = (channel: "email" | "push") => optional.filter((event) => preferences.optional[event.preference!][channel]).length;
  if (!optional.length) return "Inbox and required alerts are always on";
  return `Push ${channelCount("push")} of ${optional.length} · Email ${channelCount("email")} of ${optional.length}`;
}

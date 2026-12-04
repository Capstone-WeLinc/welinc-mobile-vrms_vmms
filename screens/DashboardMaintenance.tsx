import { ChevronDown, ChevronUp } from "lucide-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { MaintenanceSchedule } from "../database/tables";
import { Card, Divider, Row } from "../vrms/ui/primitives";
import { type as text, ui } from "../vrms/ui/tokens";
import type { DashboardWorkOrderFilter, DashboardWorkOrderStatus } from "./workOrderDashboardFilter";

// VRMS spec 0035 child 0002, AC-3 and AC-35 (board D3): VMMS's overview under Today. Same counts
// and taps as before, in plain tiles: no colour carries meaning, so there is no legend.

type MechanicPerformanceSummary = {
  key: string;
  mechanic: string;
  totalOrders: number;
  pending: number;
  due: number;
  inProgress: number;
  overdue: number;
  awaitingReview: number;
  completed: number;
  returned: number;
  checklistItemsDone: number;
  checklistItemsTotal: number;
};

type MechanicWorkMetric = {
  label: DashboardWorkOrderStatus;
  value: number;
};

function getScheduleWorkflowStatus(schedule: MaintenanceSchedule, progress: Record<string, unknown>): string {
  switch (schedule.status) {
    case "PENDING": return "Pending";
    case "DUE": return "Due";
    case "OVERDUE": return "Overdue";
    case "COMPLETED": return "Completed";
    case "CANCELLED": return "Cancelled";
  }
  if (typeof progress.workflowStatus === "string") return progress.workflowStatus;
  switch (schedule.status) {
    case "DONE": return "Done";
    case "IN_PROGRESS": return "In Progress";
    default: return "Pending";
  }
}

function summarizeMechanicWork(schedules: MaintenanceSchedule[]): MechanicPerformanceSummary[] {
  const summaries = new Map<string, MechanicPerformanceSummary>();
  schedules
    .filter((schedule) => schedule.assignedMechanicId && schedule.status !== "CANCELLED")
    .forEach((schedule) => {
      let progress: Record<string, unknown> = {};
      try {
        progress = schedule.workOrderProgress ? JSON.parse(schedule.workOrderProgress) as Record<string, unknown> : {};
      } catch {
        progress = {};
      }
      const key = schedule.assignedMechanicId!;
      const summary = summaries.get(key) ?? {
        key,
        mechanic: schedule.assignedMechanic || "Assigned mechanic",
        totalOrders: 0,
        pending: 0,
        due: 0,
        inProgress: 0,
        overdue: 0,
        awaitingReview: 0,
        completed: 0,
        returned: 0,
        checklistItemsDone: 0,
        checklistItemsTotal: 0,
      };
      const status = getScheduleWorkflowStatus(schedule, progress);
      const items = Array.isArray(progress.executionItems) ? progress.executionItems as { status?: unknown }[] : [];
      summary.totalOrders += 1;
      summary.checklistItemsTotal += items.length;
      summary.checklistItemsDone += items.filter((item) => item.status === "checked" || item.status === "changed").length;
      if (status === "Completed") summary.completed += 1;
      else if (status === "Rejected" || status === "Returned" || status === "For Repair") summary.returned += 1;
      else if (status === "Done" || status === "For Verification" || progress.mechanicSubmitted === true) summary.awaitingReview += 1;
      else if (status === "In Progress") summary.inProgress += 1;
      else if (status === "Due") summary.due += 1;
      else if (status === "Overdue") summary.overdue += 1;
      else if (status !== "Cancelled") summary.pending += 1;
      summaries.set(key, summary);
    });
  return Array.from(summaries.values()).sort((left, right) => left.mechanic.localeCompare(right.mechanic));
}

function getMechanicWorkMetrics(
  summary: MechanicPerformanceSummary,
  prioritizeReview = false,
): MechanicWorkMetric[] {
  const pending = { label: "Pending", value: summary.pending } satisfies MechanicWorkMetric;
  const due = { label: "Due", value: summary.due } satisfies MechanicWorkMetric;
  const inProgress = { label: "In Progress", value: summary.inProgress } satisfies MechanicWorkMetric;
  const overdue = { label: "Overdue", value: summary.overdue } satisfies MechanicWorkMetric;
  const awaitingReview = { label: "Awaiting Review", value: summary.awaitingReview } satisfies MechanicWorkMetric;
  const completed = { label: "Completed", value: summary.completed } satisfies MechanicWorkMetric;
  const returned = { label: "Returned", value: summary.returned } satisfies MechanicWorkMetric;

  return prioritizeReview
    ? [awaitingReview, overdue, inProgress, due, pending, returned, completed]
    : [pending, due, inProgress, overdue, awaitingReview, completed, returned];
}

type OpenWorkOrders = (filter: DashboardWorkOrderFilter) => void;

export function DashboardMaintenance({ schedules, chief, onOpenWorkOrders }: { schedules: MaintenanceSchedule[]; chief: boolean; onOpenWorkOrders: OpenWorkOrders }) {
  const [openMechanic, setOpenMechanic] = useState<string | null>(null);
  const summaries = summarizeMechanicWork(schedules);

  return (
    <View style={styles.section}>
      <View style={styles.head}>
        <Text style={styles.title} accessibilityRole="header">Maintenance</Text>
        <Text style={text.cap}>{chief ? "Assigned mechanics" : "Work orders"}</Text>
      </View>
      {summaries.length === 0 ? (
        <Card style={styles.body}>
          <Text style={styles.empty}>{chief ? "No mechanics on your work orders yet." : "No work orders assigned to you yet."}</Text>
        </Card>
      ) : chief ? (
        <Card>
          {summaries.map((summary, index) => {
            const open = openMechanic === summary.key;
            const Chevron = open ? ChevronUp : ChevronDown;
            return (
              <View key={summary.key}>
                {index > 0 ? <Divider /> : null}
                <Row
                  label={`${open ? "Hide" : "Show"} work orders of ${summary.mechanic}, ${orders(summary.totalOrders)}`}
                  onPress={() => setOpenMechanic(open ? null : summary.key)}
                >
                  <View style={styles.avatar}>
                    <Text style={styles.avatarText} maxFontSizeMultiplier={1.2}>{initials(summary.mechanic)}</Text>
                  </View>
                  <View style={styles.flex}>
                    <Text style={styles.name} numberOfLines={1}>{summary.mechanic}</Text>
                    <Text style={text.cap}>{orders(summary.totalOrders)}</Text>
                  </View>
                  <Chevron size={18} color={ui.faint} />
                </Row>
                {open ? (
                  <View style={styles.details}>
                    <Overview
                      summary={summary}
                      chief
                      onPick={(status) => {
                        setOpenMechanic(null);
                        onOpenWorkOrders({ status, mechanicId: summary.key, mechanicName: summary.mechanic });
                      }}
                    />
                  </View>
                ) : null}
              </View>
            );
          })}
        </Card>
      ) : (
        summaries.map((summary) => (
          <Card key={summary.key} style={styles.body}>
            <Overview summary={summary} onPick={(status) => onOpenWorkOrders({ status, mechanicId: null, mechanicName: null })} />
          </Card>
        ))
      )}
    </View>
  );
}

/** The seven counts as tiles that open the filtered list, then the checklist bar. */
function Overview({ summary, chief = false, onPick }: { summary: MechanicPerformanceSummary; chief?: boolean; onPick: (status: DashboardWorkOrderStatus) => void }) {
  const { checklistItemsDone: done, checklistItemsTotal: total } = summary;
  const percent = total ? Math.round((done / total) * 100) : 0;
  return (
    <View style={styles.overview}>
      <View style={styles.tiles}>
        {getMechanicWorkMetrics(summary, chief).map(({ label, value }) => {
          const name = label.charAt(0) + label.slice(1).toLowerCase();
          return (
            <Pressable
              key={label}
              accessibilityRole="button"
              accessibilityLabel={`${name}, ${orders(value)}`}
              onPress={() => onPick(label)}
              style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
            >
              <Text style={[styles.count, value === 0 && styles.zero]} maxFontSizeMultiplier={1.3}>{value}</Text>
              <Text style={styles.tileLabel} maxFontSizeMultiplier={1.2}>{name}</Text>
            </Pressable>
          );
        })}
      </View>
      <View>
        <View style={styles.progressHead}>
          <Text style={styles.progressLabel}>Checklist progress</Text>
          <Text style={text.cap}>{total > 0 ? `${done}/${total} · ${percent}%` : "No checklist items"}</Text>
        </View>
        {total > 0 ? (
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${percent}%` }]} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

const orders = (count: number) => `${count} ${count === 1 ? "work order" : "work orders"}`;
const initials = (name: string) =>
  name.trim().split(/\s+/).map((part) => part[0] ?? "").slice(0, 2).join("").toUpperCase();

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  section: { gap: 10 },
  head: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  title: { fontSize: 17, fontWeight: "600", color: ui.ink },
  body: { padding: 14 },
  empty: { fontSize: 14, color: ui.muted },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: ui.navyTint, alignItems: "center", justifyContent: "center" },
  avatarText: { fontSize: 15, fontWeight: "600", color: ui.navy },
  name: { fontSize: 15, fontWeight: "600", color: ui.ink },
  details: { paddingHorizontal: 14, paddingBottom: 14 },
  overview: { gap: 16 },
  tiles: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tile: { flexBasis: "22%", flexGrow: 1, minHeight: 76, paddingVertical: 8, paddingHorizontal: 5, alignItems: "center", borderRadius: 14, backgroundColor: ui.softPress, gap: 2 },
  pressed: { backgroundColor: ui.soft },
  count: { fontFamily: "monospace", fontSize: 22, fontWeight: "600", color: ui.ink },
  zero: { color: ui.faint },
  tileLabel: { fontSize: 11, color: ui.body, textAlign: "center" },
  progressHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 8 },
  progressLabel: { fontSize: 14, fontWeight: "600", color: ui.ink },
  track: { height: 8, marginTop: 8, borderRadius: 4, overflow: "hidden", backgroundColor: ui.ringTrack },
  fill: { height: "100%", borderRadius: 4, backgroundColor: ui.navy },
});

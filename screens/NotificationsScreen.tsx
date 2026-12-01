import { useCallback, useEffect, useRef, useState } from "react";
import { workOrderStatusColors, workOrderStatusTextColor } from "./workOrderStatusColors";
import { MaintenanceStatusLegend } from "../components/MaintenanceStatusLegend";
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { acknowledgeFuelAnomaly, getFuelAnomalyApprovals, type FuelAnomalyApproval, type MaintenanceNotification } from "../services/NotificationService";
import { MobilePageHeader } from "../components/MobilePageHeader";
import { getPendingCriticalFuelApprovals, shouldShowFuelAnomalyApprovalPanel } from "../services/fuelAnomalyApprovalVisibility";
import { mergeInbox, type VrmsInboxItem } from "../vrms/logic/inboxMerge";

const notificationColors = {
  CREATED: workOrderStatusColors.pending,
  DUE: workOrderStatusColors.due,
  OVERDUE: workOrderStatusColors.overdue,
  ODOMETER_BUFFER: workOrderStatusColors.due,
  FUEL_ANOMALY: workOrderStatusColors.overdue,
  ESCALATION: { backgroundColor: "#fff7ed", borderColor: "#c2410c" },
  CRITICAL_ESCALATION: { backgroundColor: "#fff1f2", borderColor: "#b91c1c" },
  REPORT: { backgroundColor: "#eff6ff", borderColor: "#2563eb" },
  GENERAL: { backgroundColor: "#f8fafc", borderColor: "#94a3b8" },
};

const labels = {
  CREATED: "New assignment",
  DUE: "Due",
  OVERDUE: "Overdue",
  ODOMETER_BUFFER: "Odometer reminder",
  FUEL_ANOMALY: "Fuel anomaly",
  ESCALATION: "Overdue escalation",
  CRITICAL_ESCALATION: "Critical escalation",
  REPORT: "Fleet report",
  GENERAL: "Notification",
};

export function NotificationsScreen({ notifications, loading, error, onRefresh, onOpen, onLoadingChange, accessRole, unreadCount = 0, totalCount = notifications.length, hasMore = false, loadingMore = false, onLoadMore, onMarkAllRead, showVmms = true, vrms }: {
  notifications: MaintenanceNotification[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void | Promise<void>;
  onOpen: (notification: MaintenanceNotification) => void;
  onLoadingChange?: (loading: boolean) => void;
  accessRole: "chiefMechanic" | "mechanic";
  unreadCount?: number;
  totalCount?: number;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void | Promise<void>;
  onMarkAllRead?: () => void | Promise<void>;
  /** VRMS spec 0035, AC-3: VMMS's own panels only for a VMMS person. */
  showVmms?: boolean;
  /** VRMS spec 0035, AC-15: VRMS's inbox merged in by time, each item tagged with its system. */
  vrms?: {
    items: VrmsInboxItem[];
    hasMore: boolean;
    error: string | null;
    onOpen: (item: VrmsInboxItem) => void;
  };
}) {
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const [fuelAnomalies, setFuelAnomalies] = useState<FuelAnomalyApproval[]>([]);
  const [fuelLoading, setFuelLoading] = useState(false);
  const [fuelError, setFuelError] = useState<string | null>(null);
  const fuelRequestId = useRef(0);
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const [acknowledging, setAcknowledging] = useState<Record<string, boolean>>({});
  const showFuel = showVmms && shouldShowFuelAnomalyApprovalPanel(accessRole);
  const pendingFuelApprovals = getPendingCriticalFuelApprovals(accessRole, fuelAnomalies);
  const merged = mergeInbox(
    { system: "VMMS", items: notifications, hasMore },
    { system: "VRMS", items: vrms?.items ?? [], hasMore: vrms?.hasMore ?? false },
  );

  const refreshFuelAnomalies = useCallback(async () => {
    const requestId = ++fuelRequestId.current;
    if (!showFuel) {
      setFuelLoading(false);
      return;
    }
    setFuelLoading(true);
    try {
      const anomalies = await getFuelAnomalyApprovals();
      if (requestId !== fuelRequestId.current) return;
      setFuelAnomalies(anomalies);
      setFuelError(null);
    } catch (requestError) {
      if (requestId !== fuelRequestId.current) return;
      setFuelError(requestError instanceof Error ? requestError.message : "Unable to load fuel approvals.");
    } finally {
      if (requestId === fuelRequestId.current) setFuelLoading(false);
    }
  }, [showFuel]);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void refreshFuelAnomalies(); }, [refreshFuelAnomalies]);

  const acknowledge = async (anomalyId: string) => {
    setAcknowledging((current) => ({ ...current, [anomalyId]: true }));
    setFuelError(null);
    try {
      await acknowledgeFuelAnomaly(anomalyId, remarks[anomalyId]?.trim() || undefined);
      setRemarks((current) => ({ ...current, [anomalyId]: "" }));
      await refreshFuelAnomalies();
      await onRefresh();
    } catch (requestError) {
      setFuelError(requestError instanceof Error ? requestError.message : "Unable to acknowledge this fuel anomaly.");
    } finally {
      setAcknowledging((current) => {
        const next = { ...current };
        delete next[anomalyId];
        return next;
      });
    }
  };

  const handlePullRefresh = async () => {
    if (pullRefreshing) return;
    setPullRefreshing(true);
    onLoadingChange?.(true);
    try {
      await onRefresh();
      await refreshFuelAnomalies();
    } finally {
      setPullRefreshing(false);
      onLoadingChange?.(false);
    }
  };
  useEffect(() => {
    onLoadingChange?.(loading);
    return () => onLoadingChange?.(false);
  }, [loading, onLoadingChange]);
  const renderVmms = (item: MaintenanceNotification) => (
        <TouchableOpacity key={`${item.source}-${item.id}`} style={[styles.card, notificationColors[item.kind]]} accessibilityRole="button" accessibilityLabel={`${item.readAt ? "Read" : "Unread"}. ${item.kind === "CRITICAL_ESCALATION" ? "Critical alert. " : ""}${item.message}${item.scheduleId ? ". Open work order." : ". Mark as read."}`} onPress={() => onOpen(item)}>
          <View style={styles.row}>
            <Text style={[styles.label, item.kind === "CRITICAL_ESCALATION" && styles.criticalLabel]}>{vrms ? <Text style={styles.systemTag}>VMMS</Text> : null}{vrms ? "  " : ""}{labels[item.kind]}</Text>
            {!item.readAt ? <Text style={styles.label}>New</Text> : null}
          </View>
          <Text style={styles.message}>{item.message}</Text>
          <Text style={styles.date}>{new Date(item.createdAt).toLocaleString()}</Text>
        </TouchableOpacity>
      
  );

  return (
    <ScrollView testID="notifications-scroll-view" contentContainerStyle={styles.container} refreshControl={<RefreshControl refreshing={pullRefreshing} onRefresh={() => { void handlePullRefresh().catch(() => undefined); }} colors={["#1a1f6e", "#d4a93f"]} tintColor="#1a1f6e" progressBackgroundColor="#ffffff" />}>
      <MobilePageHeader title="Notifications" subtitle={vrms ? "Maintenance and repair updates" : "Maintenance updates and alerts"} />
      {showVmms ? <MaintenanceStatusLegend /> : null}
      <View style={styles.inboxActions}>
        <Text style={styles.inboxCount}>{unreadCount} unread · {totalCount} total</Text>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Mark all notifications as read"
          onPress={() => void onMarkAllRead?.()}
          disabled={!unreadCount || !onMarkAllRead}
          style={[styles.markAllButton, (!unreadCount || !onMarkAllRead) && styles.disabledButton]}
        >
          <Text style={styles.markAllButtonText}>Mark all read</Text>
        </TouchableOpacity>
      </View>
      {showFuel ? (
        <View style={styles.approvalSection}>
          <Text style={styles.sectionTitle}>Critical Fuel Anomalies</Text>
          <Text style={styles.sectionDescription}>Review and acknowledge open fuel anomalies that have reached the 7-day critical stage.</Text>
          {fuelLoading ? <ActivityIndicator accessible accessibilityLabel="Loading fuel approvals" accessibilityRole="progressbar" color="#1a1f6e" /> : null}
          {fuelError ? <Text accessibilityRole="alert" style={styles.error}>{fuelError}</Text> : null}
          {!fuelLoading && !fuelError && pendingFuelApprovals.length === 0 ? <Text style={styles.emptyApproval}>No critical fuel approvals pending.</Text> : null}
          {pendingFuelApprovals.map((item) => (
            <View key={item.id} style={styles.approvalCard}>
              <Text style={styles.approvalTitle}>{item.vehicle.plateNumber} - Critical fuel anomaly</Text>
              <Text style={styles.approvalDetail}>{item.efficiency.toFixed(1)} km/L vs. {item.rollingAverage.toFixed(1)} km/L rolling average</Text>
              <Text style={styles.approvalDetail}>{item.note?.trim() || "Operations has not added a resolution note."}</Text>
              <TextInput value={remarks[item.id] ?? ""} onChangeText={(value) => setRemarks((current) => ({ ...current, [item.id]: value }))} placeholder="Optional acknowledgment remark" style={styles.remarkInput} multiline />
              <TouchableOpacity accessibilityRole="button" onPress={() => void acknowledge(item.id)} disabled={Boolean(acknowledging[item.id])} style={[styles.ackButton, acknowledging[item.id] && styles.disabledButton]}>
                <Text style={styles.ackButtonText}>{acknowledging[item.id] ? "Saving..." : "Acknowledge anomaly"}</Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>
      ) : null}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      {vrms?.error ? <Text accessibilityRole="alert" style={styles.error}>{vrms.error}</Text> : null}
      {!loading && !error && !vrms?.error && !merged.entries.length ? <Text>No notifications yet.</Text> : null}
      {merged.entries.map((entry) => entry.system === "VRMS" ? (
        <TouchableOpacity key={entry.key} style={[styles.card, styles.vrmsCard]} accessibilityRole="button" accessibilityLabel={`${entry.item.isRead ? "Read" : "Unread"}. Repairs. ${entry.item.title}. ${entry.item.message}`} onPress={() => vrms?.onOpen(entry.item)}>
          <View style={styles.row}>
            <Text style={styles.label}><Text style={styles.systemTag}>VRMS</Text>  {entry.item.title}</Text>
            {!entry.item.isRead ? <Text style={styles.label}>New</Text> : null}
          </View>
          <Text style={styles.message}>{entry.item.message}</Text>
          <Text style={styles.date}>{new Date(entry.item.createdAt).toLocaleString()}</Text>
        </TouchableOpacity>
      ) : renderVmms(entry.item))}
      {merged.hasMore && onLoadMore ? (
        <TouchableOpacity
          accessibilityRole="button"
          onPress={() => void onLoadMore()}
          disabled={loadingMore}
          style={[styles.loadMoreButton, loadingMore && styles.disabledButton]}
        >
          <Text style={styles.loadMoreButtonText}>
            {loadingMore ? "Loading older notifications..." : "Load older notifications"}
          </Text>
        </TouchableOpacity>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 20, gap: 12, flexGrow: 1 },
  inboxActions: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  inboxCount: { color: "#555", fontSize: 13 },
  markAllButton: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: "#1a1f6e" },
  markAllButtonText: { color: "#fff", fontWeight: "700" },
  loadMoreButton: { alignItems: "center", paddingVertical: 12, borderRadius: 8, borderWidth: 1, borderColor: "#1a1f6e" },
  loadMoreButtonText: { color: "#1a1f6e", fontWeight: "700" },
  card: { padding: 16, borderRadius: 12, backgroundColor: "#fff", borderWidth: 1, borderColor: "#dedede" },
  vrmsCard: { backgroundColor: "#f8fafc", borderColor: "#94a3b8" },
  systemTag: { fontSize: 11, fontWeight: "700", color: "#475569", letterSpacing: 0.5 },

  row: { flexDirection: "row", justifyContent: "space-between", marginBottom: 8 },
  label: { fontWeight: "700", color: workOrderStatusTextColor },
  criticalLabel: { color: "#991b1b" },
  message: { color: "#292929", lineHeight: 22 },
  date: { color: "#666", fontSize: 12, marginTop: 10 },
  error: { color: "#a32121" },
  approvalSection: { gap: 10, padding: 16, borderRadius: 12, borderWidth: 1, borderColor: "#e2b552", backgroundColor: "#fffaf0" },
  sectionTitle: { color: "#1a1f6e", fontSize: 17, fontWeight: "700" },
  sectionDescription: { color: "#555", lineHeight: 20 },
  emptyApproval: { color: "#555", fontSize: 13 },
  approvalCard: { gap: 8, padding: 14, borderRadius: 10, borderWidth: 1, borderColor: "#e1c477", backgroundColor: "#fff" },
  approvalTitle: { color: "#8c1d18", fontWeight: "700" },
  approvalDetail: { color: "#333", lineHeight: 20 },
  remarkInput: { minHeight: 44, borderWidth: 1, borderColor: "#ccc", borderRadius: 8, padding: 10, textAlignVertical: "top" },
  ackButton: { alignItems: "center", paddingVertical: 11, borderRadius: 8, backgroundColor: "#1a1f6e" },
  ackButtonText: { color: "#fff", fontWeight: "700" },
  disabledButton: { opacity: 0.6 },
});

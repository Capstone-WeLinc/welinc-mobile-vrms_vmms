import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react-native";
import { toast } from "sonner-native";
import { SystemTag } from "../components/SystemTag";
import { workOrderStatusTextColor } from "./workOrderStatusColors";
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { acknowledgeFuelAnomaly, getFuelAnomalyApprovals, type FuelAnomalyApproval, type MaintenanceNotification } from "../services/NotificationService";
import { getPendingCriticalFuelApprovals, shouldShowFuelAnomalyApprovalPanel } from "../services/fuelAnomalyApprovalVisibility";
import {
  buildInboxRows,
  newRowKeys,
  sectionInbox,
  type InboxRow,
  type VrmsGroupedInbox,
  type VrmsGroupItem,
  type VrmsInboxGroup,
  type VrmsNowTag,
} from "../services/inboxRows";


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
  /** VRMS spec 0035 child 0002, AC-31 and AC-32: VRMS's grouped inbox merged in by time. */
  vrms?: {
    inbox: VrmsGroupedInbox;
    onOpen: (group: VrmsInboxGroup) => void;
    eventName: (type: string, title: string) => string;
    nowTag?: VrmsNowTag;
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
  const merged = buildInboxRows(
    { system: "VMMS", items: notifications, hasMore },
    { system: "VRMS", items: vrms?.inbox.groups ?? [], hasMore: vrms?.inbox.hasMore ?? false },
  );
  // AC-32: a row read on screen stays in New until the next refresh
  const [stickyNew, setStickyNew] = useState<Set<string>>(() => new Set());
  const unreadNow = newRowKeys(merged.rows);
  const unreadKey = [...unreadNow].sort().join("|");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStickyNew((current) => (unreadNow.size && [...unreadNow].some((key) => !current.has(key)) ? new Set([...current, ...unreadNow]) : current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unreadKey]);
  const sections = useMemo(() => sectionInbox(merged.rows, new Date(), stickyNew), [merged.rows, stickyNew]);
  const [openGroups, setOpenGroups] = useState<Record<string, VrmsGroupItem[] | true>>({});
  const toggleGroup = async (group: VrmsInboxGroup) => {
    if (openGroups[group.key]) {
      setOpenGroups(({ [group.key]: _closed, ...rest }) => rest);
      return;
    }
    setOpenGroups((current) => ({ ...current, [group.key]: true }));
    if (group.itemCount > group.items.length && group.ticket && vrms) {
      const all = await vrms.inbox.loadGroupItems(group.ticket.id).catch(() => null);
      if (all) setOpenGroups((current) => (current[group.key] ? { ...current, [group.key]: all } : current));
    }
  };

  // AC-32: both systems' read all, then "All marked as read" with Undo for the VRMS items
  const markAllRead = async () => {
    try {
      const ids = vrms ? await vrms.inbox.markAllRead() : [];
      await onMarkAllRead?.();
      setStickyNew(new Set());
      toast("All marked as read", ids.length && vrms ? { action: { label: "Undo", onClick: () => void vrms.inbox.undo(ids) } } : undefined);
    } catch {
      toast("Couldn't mark all as read", { description: "Mark all as read needs a connection." });
    }
  };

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
      await Promise.all([onRefresh(), vrms?.inbox.refresh()]);
      await refreshFuelAnomalies();
      setStickyNew(new Set());
    } finally {
      setPullRefreshing(false);
      onLoadingChange?.(false);
    }
  };
  useEffect(() => {
    onLoadingChange?.(loading);
    return () => onLoadingChange?.(false);
  }, [loading, onLoadingChange]);
  const time = (iso: string) => {
    const at = new Date(iso);
    const today = new Date().toDateString() === at.toDateString();
    return today ? at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : at.toLocaleDateString([], { day: "numeric", month: "short" });
  };

  // I1c with U2: one row per ticket (VRMS) or per item (VMMS); unread rows get the navy badge
  const renderRow = (row: InboxRow, inNew: boolean) => {
    const unread = row.unread;
    if (row.system === "VMMS") {
      const item = row.item;
      return (
        <TouchableOpacity
          style={styles.item}
          accessibilityRole="button"
          accessibilityLabel={`${unread ? "Unread" : "Read"}. ${item.kind === "CRITICAL_ESCALATION" ? "Critical alert. " : ""}${labels[item.kind]}. ${item.message}${item.scheduleId ? ". Open work order." : ""}`}
          onPress={() => onOpen(item)}
        >
          <UnreadDot unread={unread} />
          <View style={styles.flex}>
            <View style={styles.titleLine}>
              <Text numberOfLines={1} style={[styles.event, unread && styles.eventUnread, !inNew && styles.muted, item.kind === "CRITICAL_ESCALATION" && styles.criticalLabel]}>
                {labels[item.kind]}
              </Text>
              <Text style={styles.when}>{time(item.createdAt)}</Text>
            </View>
            <Text numberOfLines={2} style={[styles.line, !inNew && styles.muted]}>{item.message}</Text>
            <SystemTag system="VMMS" />
          </View>
        </TouchableOpacity>
      );
    }
    const group = row.group;
    const latest = group.latest;
    const earlier = group.itemCount - 1;
    const open = openGroups[group.key];
    const earlierItems = Array.isArray(open) ? open.filter((entry) => entry.id !== latest.id) : group.items.slice(1);
    const tag = group.ticket && vrms?.nowTag ? vrms.nowTag(group.ticket.id, latest) : null;
    const name = vrms ? vrms.eventName(latest.type, latest.title) : latest.title;
    return (
      <View>
        <TouchableOpacity
          style={styles.item}
          accessibilityRole="button"
          accessibilityLabel={`${unread ? "Unread" : "Read"}. Repairs. ${group.ticket?.plate ?? ""} ${name}. ${latest.message}`}
          onPress={() => vrms?.onOpen(group)}
        >
          <UnreadDot unread={unread} />
          <View style={styles.flex}>
            <View style={styles.titleLine}>
              {group.ticket?.plate ? <Text style={styles.plate}>{group.ticket.plate}</Text> : null}
              <Text numberOfLines={1} style={[styles.event, unread && styles.eventUnread, !inNew && styles.muted, styles.flex]}>{name}</Text>
              <Text style={styles.when}>{time(latest.createdAt)}</Text>
            </View>
            <Text numberOfLines={open ? undefined : 2} style={[styles.line, !inNew && styles.muted]}>{latest.message}</Text>
            <SystemTag system="VRMS" extra={tag ?? undefined} />
          </View>
        </TouchableOpacity>
        {earlier > 0 ? (
          <TouchableOpacity accessibilityRole="button" style={styles.fold} onPress={() => void toggleGroup(group)}>
            {open ? <ChevronDown size={16} color="#475569" /> : <ChevronRight size={16} color="#475569" />}
            <Text style={styles.foldText}>{earlier === 1 ? "1 earlier update" : `${earlier} earlier updates`}</Text>
          </TouchableOpacity>
        ) : null}
        {open
          ? earlierItems.map((entry) => (
              <View key={entry.id} style={styles.earlier}>
                {/* Folded open: each earlier update in full */}
                <Text style={styles.earlierText}>
                  <Text style={styles.earlierEvent}>{vrms ? vrms.eventName(entry.type, entry.title) : entry.title}</Text>
                  {"  "}
                  {entry.message}
                </Text>
                <Text style={styles.when}>{time(entry.createdAt)}</Text>
              </View>
            ))
          : null}
      </View>
    );
  };

  return (
    <ScrollView testID="notifications-scroll-view" contentContainerStyle={styles.container} refreshControl={<RefreshControl refreshing={pullRefreshing} onRefresh={() => { void handlePullRefresh().catch(() => undefined); }} colors={["#1a1f6e", "#d4a93f"]} tintColor="#1a1f6e" progressBackgroundColor="#ffffff" />}>
      <View style={styles.inboxActions}>
        <Text style={styles.inboxCount}>{unreadCount} unread · {totalCount} total</Text>
        {/* Unread items on pages not loaded yet: Mark all sits here when New is empty */}
        {unreadCount > 0 && sections[0]?.kind !== "new" ? (
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Mark all notifications as read" onPress={() => void markAllRead()}>
            <Text style={styles.markAll}>Mark all as read</Text>
          </TouchableOpacity>
        ) : null}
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
      {vrms?.inbox.error ? (
        <View style={styles.retryLine}>
          <Text accessibilityRole="alert" style={[styles.error, styles.flex]}>{vrms.inbox.error}</Text>
          <TouchableOpacity accessibilityRole="button" onPress={() => void vrms.inbox.refresh()}>
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {!loading && !vrms?.inbox.loading && !error && !vrms?.inbox.error && !merged.rows.length ? <Text style={styles.empty}>No notifications yet.</Text> : null}
      {sections.map((section) => (
        <View key={section.kind === "new" ? "new" : section.title} style={styles.section}>
          <View style={styles.sectionHead}>
            <Text style={styles.sectionLabel}>{section.title}</Text>
            {section.kind === "new" && unreadCount > 0 ? (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Mark all notifications as read" onPress={() => void markAllRead()}>
                <Text style={styles.markAll}>Mark all as read</Text>
              </TouchableOpacity>
            ) : null}
          </View>
          <View style={styles.list}>
            {section.rows.map((row, index) => (
              <View key={row.key}>
                {index > 0 ? <View style={styles.divider} /> : null}
                {renderRow(row, section.kind === "new")}
              </View>
            ))}
          </View>
        </View>
      ))}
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
      {!merged.hasMore && merged.rows.length > 0 ? <Text style={styles.end}>No older notifications</Text> : null}
    </ScrollView>
  );
}

/** Unread: one small navy dot beside a bold title; read rows keep the space so titles line up. */
function UnreadDot({ unread }: { unread: boolean }) {
  return <View style={[styles.dot, unread && styles.dotOn]} accessibilityElementsHidden importantForAccessibility="no" />;
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  section: { gap: 8 },
  sectionHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 4 },
  sectionLabel: { fontSize: 13, fontWeight: "700", color: "#475569", textTransform: "uppercase", letterSpacing: 0.4 },
  markAll: { fontSize: 14, fontWeight: "700", color: "#1a1f6e" },
  list: { backgroundColor: "#fff", borderRadius: 14, overflow: "hidden" },
  divider: { height: 1, backgroundColor: "#eef0f5", marginLeft: 30 },
  item: { flexDirection: "row", gap: 8, paddingHorizontal: 14, paddingVertical: 12, minHeight: 60 },
  dot: { width: 8, height: 8, borderRadius: 999, marginTop: 7 },
  dotOn: { backgroundColor: "#1a1f6e" },
  titleLine: { flexDirection: "row", alignItems: "center", gap: 8 },
  plate: { fontSize: 15, fontWeight: "700", color: "#0f172a" },
  event: { fontSize: 15, color: "#0f172a", fontWeight: "500", flexShrink: 1 },
  eventUnread: { fontWeight: "700" },
  muted: { color: "#64748b" },
  when: { marginLeft: "auto", fontSize: 12, color: "#64748b" },
  line: { fontSize: 14, color: "#334155", marginTop: 2 },
  fold: { flexDirection: "row", alignItems: "center", gap: 4, paddingLeft: 30, paddingBottom: 10, minHeight: 32 },
  foldText: { fontSize: 13, color: "#475569", fontWeight: "600" },
  earlier: { flexDirection: "row", alignItems: "flex-start", gap: 8, paddingLeft: 30, paddingRight: 14, paddingBottom: 10 },
  earlierText: { flex: 1, fontSize: 14, lineHeight: 20, color: "#334155" },
  earlierEvent: { fontWeight: "600", color: "#0f172a" },
  retryLine: { flexDirection: "row", alignItems: "center", gap: 12 },
  retryText: { color: "#1a1f6e", fontWeight: "700" },
  end: { color: "#94a3b8", textAlign: "center", fontSize: 13, paddingVertical: 8 },
  empty: { color: "#64748b", textAlign: "center", marginTop: 24 },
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

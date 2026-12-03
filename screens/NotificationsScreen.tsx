import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCheck, CheckCircle2, ChevronDown, Inbox as InboxIcon, Play, TriangleAlert, WifiOff } from "lucide-react-native";
import { toast } from "sonner-native";
import { SystemTag } from "../components/SystemTag";
import { maintenanceLook, repairLook, type EventLook } from "./inboxLook";
import { EmptyState, Plate, SkeletonRows } from "../vrms/ui/primitives";
import { radius, ui } from "../vrms/ui/tokens";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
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

export function NotificationsScreen({ notifications, loading, error, onRefresh, onOpen, onLoadingChange, accessRole, unreadCount = 0, hasMore = false, loadingMore = false, onLoadMore, onMarkAllRead, showVmms = true, offline = false, plates = {}, vrms }: {
  notifications: MaintenanceNotification[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void | Promise<void>;
  onOpen: (notification: MaintenanceNotification) => void;
  onLoadingChange?: (loading: boolean) => void;
  accessRole: "chiefMechanic" | "mechanic";
  unreadCount?: number;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void | Promise<void>;
  onMarkAllRead?: () => void | Promise<void>;
  /** VRMS spec 0035, AC-3: VMMS's own panels only for a VMMS person. */
  showVmms?: boolean;
  offline?: boolean;
  /** Plates by work order id: VMMS's notifications carry none. */
  plates?: Record<string, string>;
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
    if (offline) {
      toast("Marking as read needs a connection");
      return;
    }
    try {
      const ids = vrms ? await vrms.inbox.markAllRead() : [];
      await onMarkAllRead?.();
      setStickyNew(new Set());
      toast("All marked as read", ids.length && vrms ? { action: { label: "Undo", onClick: () => void vrms.inbox.undo(ids) } } : undefined);
    } catch {
      toast("Couldn't mark all as read. Try again.");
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
  // A day section already names the day, so its rows show the time; New mixes days
  const time = (iso: string, inNew: boolean) => {
    const at = new Date(iso);
    const today = new Date().toDateString() === at.toDateString();
    return !inNew || today ? at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : at.toLocaleDateString([], { day: "numeric", month: "short" });
  };

  // Older rows load as the list nears its end
  const viewport = useRef(0);
  const nearEnd = (offset: number, content: number) => {
    if (!merged.hasMore || loadingMore || offline || !viewport.current || !merged.rows.length) return;
    if (offset + viewport.current >= content - 320) void onLoadMore?.();
  };
  const onScroll = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    viewport.current = nativeEvent.layoutMeasurement.height;
    nearEnd(nativeEvent.contentOffset.y, nativeEvent.contentSize.height);
  };

  // I1c with U2: one row per ticket (VRMS) or per item (VMMS); unread rows get the navy badge
  const renderRow = (row: InboxRow, inNew: boolean) => {
    const unread = row.unread;
    if (row.system === "VMMS") {
      const item = row.item;
      const scheduleId = item.actionTarget?.type === "MAINTENANCE_SCHEDULE" ? item.actionTarget.id : item.scheduleId;
      const plate = scheduleId ? plates[scheduleId] : undefined;
      return (
        <Pressable
          style={({ pressed }) => [styles.item, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={`${unread ? "Unread" : "Read"}. ${item.kind === "CRITICAL_ESCALATION" ? "Critical alert. " : ""}${plate ? `${plate}. ` : ""}${labels[item.kind]}. ${item.message}${item.scheduleId ? ". Open work order." : ""}`}
          onPress={() => onOpen(item)}
        >
          <EventIcon look={maintenanceLook(item.kind)} unread={unread} />
          <View style={styles.flex}>
            <View style={styles.titleLine}>
              {plate ? <Plate plate={plate} /> : null}
              <Text numberOfLines={1} style={[styles.event, unread && styles.eventUnread, item.kind === "CRITICAL_ESCALATION" && styles.criticalLabel]}>
                {labels[item.kind]}
              </Text>
              <Text style={styles.when}>{time(item.createdAt, inNew)}</Text>
            </View>
            <Text numberOfLines={2} style={[styles.line, unread && styles.lineUnread]}>{item.message}</Text>
            <SystemTag system="VMMS" />
          </View>
        </Pressable>
      );
    }
    const group = row.group;
    const latest = group.latest;
    const earlier = group.itemCount - 1;
    const open = openGroups[group.key];
    const earlierItems = Array.isArray(open) ? open.filter((entry) => entry.id !== latest.id) : group.items.filter((entry) => entry.id !== latest.id);
    const tag = group.ticket && vrms?.nowTag ? vrms.nowTag(group.ticket.id, latest) : null;
    const name = vrms ? vrms.eventName(latest.type, latest.title) : latest.title;
    const earlierText = earlier === 1 ? "1 earlier update" : `${earlier} earlier updates`;
    return (
      <View>
        <Pressable
          style={({ pressed }) => [styles.item, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={`${unread ? "Unread" : "Read"}. Repairs. ${group.ticket?.plate ?? ""} ${name}. ${latest.message}`}
          onPress={() => vrms?.onOpen(group)}
        >
          <EventIcon look={repairLook(latest.type)} unread={unread} />
          <View style={styles.flex}>
            <View style={styles.titleLine}>
              {group.ticket?.plate ? <Plate plate={group.ticket.plate} /> : null}
              <Text numberOfLines={1} style={[styles.event, unread && styles.eventUnread]}>{name}</Text>
              <Text style={styles.when}>{time(latest.createdAt, inNew)}</Text>
            </View>
            <Text numberOfLines={open ? undefined : 2} style={[styles.line, unread && styles.lineUnread]}>{latest.message}</Text>
            {tag ? <NowTag text={tag} /> : null}
            <View style={earlier > 0 && styles.besideChevron}>
              <SystemTag system="VRMS" extra={earlier > 0 ? earlierText : undefined} />
            </View>
          </View>
        </Pressable>
        {open ? (
          <View style={styles.earlierPanel}>
            {earlierItems.map((entry) => (
              <Pressable
                key={entry.id}
                accessibilityRole="button"
                style={({ pressed }) => [styles.earlier, pressed && styles.earlierPressed]}
                onPress={() => vrms?.onOpen(group)}
              >
                <Text style={[styles.earlierEvent, !entry.isRead && styles.eventUnread]}>{vrms ? vrms.eventName(entry.type, entry.title) : entry.title}</Text>
                <Text numberOfLines={2} style={styles.line}>{entry.message}</Text>
                <Text style={styles.earlierWhen}>
                  {new Date(entry.createdAt).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        {earlier > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: Boolean(open) }}
            accessibilityLabel={open ? "Hide earlier updates" : `Show ${earlierText}`}
            style={({ pressed }) => [open ? styles.chevronOpen : styles.chevron, pressed && styles.pressed]}
            onPress={() => void toggleGroup(group)}
          >
            <View style={open ? styles.flipped : undefined}>
              <ChevronDown size={20} color={ui.body} />
            </View>
          </Pressable>
        ) : null}
      </View>
    );
  };

  const anyLoading = loading || Boolean(vrms?.inbox.loading);
  const anyError = Boolean(error || vrms?.inbox.error);
  const markAll = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Mark all notifications as read"
      onPress={() => void markAllRead()}
      hitSlop={6}
      style={[styles.markAll, offline && styles.dimmed]}
    >
      <CheckCheck size={17} color={ui.navy} strokeWidth={2} />
      <Text style={styles.markAllText}>Mark all as read</Text>
    </Pressable>
  );

  return (
    <ScrollView testID="notifications-scroll-view" scrollEventThrottle={100} onScroll={onScroll} onLayout={(event: LayoutChangeEvent) => { viewport.current = event.nativeEvent.layout.height; }} onContentSizeChange={(_width, height) => nearEnd(0, height)} contentContainerStyle={styles.container} refreshControl={<RefreshControl refreshing={pullRefreshing} onRefresh={() => { void handlePullRefresh().catch(() => undefined); }} colors={["#1a1f6e", "#d4a93f"]} tintColor="#1a1f6e" progressBackgroundColor="#ffffff" />}>
      {/* Unread items on pages not loaded yet: Mark all sits here when New is empty */}
      {unreadCount > 0 && sections[0]?.kind !== "new" ? <View style={styles.sectionHead}>{markAll}</View> : null}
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
      {/* One system failing keeps the other's rows; offline, the pill in the title says enough */}
      {error && !offline ? <LoadError text="Maintenance updates didn't load" onRetry={() => void onRefresh()} /> : null}
      {vrms?.inbox.error && !offline ? <LoadError text="Repairs updates didn't load" onRetry={() => void vrms.inbox.refresh()} /> : null}
      {!merged.rows.length && anyLoading ? <SkeletonRows count={5} /> : null}
      {!merged.rows.length && !anyLoading && offline ? (
        <EmptyState icon={WifiOff} title="You're offline" body="Your updates show up here when you're back." />
      ) : null}
      {!merged.rows.length && !anyLoading && !offline && !anyError && unreadCount === 0 ? (
        <EmptyState
          icon={InboxIcon}
          title="Nothing new"
          body={!vrms ? "Updates on your maintenance show up here." : showVmms ? "Updates on your repairs and maintenance show up here." : "Updates on your repairs show up here."}
        />
      ) : null}
      {sections.map((section) => (
        <View key={section.kind === "new" ? "new" : section.title}>
          <View style={styles.sectionHead}>
            <Text accessibilityRole="header" style={styles.sectionLabel}>{section.title}</Text>
            {section.kind === "new" ? <Text style={styles.sectionCount}>{section.rows.length}</Text> : null}
            {section.kind === "new" && unreadCount > 0 ? markAll : null}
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
      {/* One fixed height: a load that fails must not resize the list and start another */}
      {merged.hasMore && onLoadMore ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Load older notifications" onPress={() => void onLoadMore()} disabled={loadingMore} style={styles.older}>
          {loadingMore ? <ActivityIndicator color={ui.navy} /> : <Text style={styles.markAllText}>Load older</Text>}
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

/** The event's tinted icon; unread rows carry a navy badge on its corner (U2, AC-31). */
function EventIcon({ look, unread }: { look: EventLook; unread: boolean }) {
  const Icon = look.icon;
  return (
    <View style={[styles.icon, { backgroundColor: look.bg }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Icon size={20} color={look.color} strokeWidth={2} />
      {unread ? <View style={styles.badge} /> : null}
    </View>
  );
}

/** What is true now, when the ticket moved on after its newest update. */
function NowTag({ text }: { text: string }) {
  const moved = text.startsWith("Now ");
  const Icon = moved ? Play : CheckCircle2;
  const color = moved ? ui.navy : ui.body;
  return (
    <View style={[styles.nowTag, { backgroundColor: moved ? ui.navyTint : ui.soft }]}>
      <Icon size={12} color={color} strokeWidth={2.2} />
      <Text style={[styles.nowTagText, { color }]}>{text}</Text>
    </View>
  );
}

function LoadError({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <View style={styles.loadError}>
      <TriangleAlert size={17} color={ui.lateFg} strokeWidth={2} />
      <Text accessibilityRole="alert" style={styles.loadErrorText}>{text}</Text>
      <Pressable accessibilityRole="button" onPress={onRetry} style={styles.retry}>
        <Text style={styles.retryText}>Retry</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  container: { paddingBottom: 24, flexGrow: 1 },
  sectionHead: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, paddingLeft: 20, paddingRight: 12, marginTop: 6 },
  sectionLabel: { fontSize: 15, fontWeight: "600", color: ui.ink },
  sectionCount: { fontSize: 13, color: ui.mutedStrong },
  markAll: { marginLeft: "auto", flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36, paddingHorizontal: 8 },
  markAllText: { fontSize: 14, fontWeight: "600", color: ui.navy },
  dimmed: { opacity: 0.4 },
  list: { marginHorizontal: 16, backgroundColor: ui.card, borderRadius: radius.card, overflow: "hidden" },
  divider: { height: 1, backgroundColor: ui.hairline, marginLeft: 68 },
  item: { flexDirection: "row", gap: 12, paddingHorizontal: 16, paddingVertical: 12, minHeight: 64 },
  pressed: { backgroundColor: ui.softPress },
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  badge: { position: "absolute", top: -1, right: -1, width: 12, height: 12, borderRadius: 6, backgroundColor: ui.navy, borderWidth: 2, borderColor: ui.card },
  titleLine: { flexDirection: "row", alignItems: "center", gap: 8 },
  event: { flex: 1, fontSize: 14, color: ui.body, fontWeight: "500" },
  eventUnread: { fontWeight: "700", color: ui.ink },
  when: { fontSize: 13, color: ui.mutedStrong },
  line: { fontSize: 14, lineHeight: 20, color: ui.mutedStrong, marginTop: 2 },
  lineUnread: { color: "#1e293b" },
  besideChevron: { paddingRight: 40 },
  nowTag: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 4, minHeight: 22, paddingHorizontal: 8, borderRadius: radius.pill, marginTop: 6 },
  nowTagText: { fontSize: 12, fontWeight: "600" },
  chevron: { position: "absolute", right: 6, bottom: 0, width: 48, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  chevronOpen: { height: 44, alignItems: "center", justifyContent: "center", backgroundColor: "#f7f8fc" },
  flipped: { transform: [{ rotate: "180deg" }] },
  earlierPanel: { backgroundColor: "#f7f8fc", borderTopWidth: 1, borderTopColor: ui.hairline, paddingVertical: 4 },
  earlier: { paddingVertical: 10, paddingLeft: 68, paddingRight: 16 },
  earlierPressed: { backgroundColor: ui.soft },
  earlierEvent: { fontSize: 14, fontWeight: "600", color: ui.inkSoft },
  earlierWhen: { fontSize: 13, color: ui.mutedStrong, marginTop: 2 },
  loadError: { flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: 16, marginTop: 8, paddingLeft: 14, paddingRight: 8, borderRadius: radius.field, borderWidth: 1, borderColor: "#f1c4bf", backgroundColor: ui.card },
  loadErrorText: { flex: 1, fontSize: 14, color: "#7f1d1d" },
  retry: { minHeight: 48, minWidth: 48, alignItems: "center", justifyContent: "center" },
  retryText: { fontSize: 15, fontWeight: "600", color: ui.navy },
  older: { height: 48, alignItems: "center", justifyContent: "center", marginTop: 8 },
  criticalLabel: { color: "#991b1b" },
  error: { color: "#a32121" },
  approvalSection: { marginHorizontal: 16, marginTop: 8, gap: 10, padding: 16, borderRadius: 12, borderWidth: 1, borderColor: "#e2b552", backgroundColor: "#fffaf0" },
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

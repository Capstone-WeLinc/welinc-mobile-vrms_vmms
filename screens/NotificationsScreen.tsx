import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCheck, CheckCircle2, ChevronDown, ChevronRight, Inbox as InboxIcon, Play, WifiOff } from "lucide-react-native";
import { LoadError } from "../components/LoadError";
import { SystemTag } from "../components/SystemTag";
import { maintenanceLook, repairLook, type EventLook } from "./inboxLook";
import { EmptyState, Plate, SkeletonRows } from "../vrms/ui/primitives";
import { radius, ui } from "../vrms/ui/tokens";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import type { MaintenanceNotification } from "../services/NotificationService";
import type { FuelApprovals } from "../services/useFuelApprovals";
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
import { notify } from "../components/notify";

const labels = {
  CREATED: "New assignment",
  DUE: "Due",
  OVERDUE: "Overdue",
  ODOMETER_BUFFER: "Odometer reminder",
  FUEL_ANOMALY: "Fuel anomaly",
  ESCALATION: "Overdue escalation",
  CRITICAL_ESCALATION: "Critical escalation",
  WORK_ORDER_REVIEW: "Work order awaiting review",
  SCHEDULE_EXTENSION: "Schedule extension",
  SCHEDULE_REVIEW: "Schedule review update",
  REPORT: "Fleet report",
  GENERAL: "Notification",
  VRMS_REFERRAL_ACCEPTED: "Repair referral accepted",
  VRMS_FUEL_REFERRAL_ACCEPTED: "Fuel referral accepted",
  VRMS_REFERRAL_REJECTED: "Repair referral rejected",
  VRMS_REPAIR_COMPLETED_REVIEW: "Repair complete · inspect work order",
  VRMS_REPAIR_CANCELLED_FOLLOWUP: "Repair cancelled · follow up",
  BMS_ODOMETER_REVIEW: "Trip odometer review",
  BMS_DEFECT_REVIEW: "Pre-trip defect review",
};

// S5: sections folded on this run of the app; a fresh start opens them all again
const foldedSections = new Set<string>();

export function NotificationsScreen({ notifications, loading, error, onRefresh, onOpen, onLoadingChange, fuel, unreadCount = 0, hasMore = false, loadingMore = false, onLoadMore, onMarkAllRead, showVmms = true, offline = false, plates = {}, vrms }: {
  notifications: MaintenanceNotification[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void | Promise<void>;
  onOpen: (notification: MaintenanceNotification) => void;
  onLoadingChange?: (loading: boolean) => void;
  /** VMMS's critical fuel anomalies, for a chief mechanic: one row opens their own screen. */
  fuel?: { source: FuelApprovals; onOpen: () => void };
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
  const merged = buildInboxRows(
    // A person without Maintenance never gets its rows, even ones left from an earlier session
    { system: "VMMS", items: showVmms ? notifications : [], hasMore: showVmms && hasMore },
    { system: "VRMS", items: vrms?.inbox.groups ?? [], hasMore: vrms?.inbox.hasMore ?? false },
  );
  // AC-32: a row read elsewhere stays in New until the next refresh; one opened here leaves it (leaveNew)
  const [stickyNew, setStickyNew] = useState<Set<string>>(() => new Set());
  const unreadNow = newRowKeys(merged.rows);
  const unreadKey = [...unreadNow].sort().join("|");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStickyNew((current) => (unreadNow.size && [...unreadNow].some((key) => !current.has(key)) ? new Set([...current, ...unreadNow]) : current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unreadKey]);
  // A row opened here leaves New at once (it is read on the phone as it opens)
  const leaveNew = (key: string) =>
    setStickyNew((current) => {
      if (!current.has(key)) return current;
      const next = new Set(current);
      next.delete(key);
      return next;
    });
  const sections = useMemo(() => sectionInbox(merged.rows, new Date(), stickyNew), [merged.rows, stickyNew]);
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set(foldedSections));
  const toggleSection = (id: string) => {
    const next = new Set(folded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    foldedSections.clear();
    next.forEach((key) => foldedSections.add(key));
    setFolded(next);
  };
  // S8: the system tag only tells two systems apart; one system needs no tag
  const bothSystems = showVmms && Boolean(vrms);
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
      notify({ kind: "refused", title: "Marking as read needs a connection" });
      return;
    }
    try {
      const ids = vrms ? await vrms.inbox.markAllRead() : [];
      await onMarkAllRead?.();
      setStickyNew(new Set());
      notify({ kind: "ok", title: "All marked as read", ...(ids.length && vrms ? { action: { label: "Undo", onPress: () => void vrms.inbox.undo(ids) } } : undefined) });
    } catch {
      notify({ kind: "err", title: "Couldn't mark all as read. Try again." });
    }
  };

  const handlePullRefresh = async () => {
    if (pullRefreshing) return;
    setPullRefreshing(true);
    onLoadingChange?.(true);
    try {
      await Promise.all([onRefresh(), vrms?.inbox.refresh()]);
      await fuel?.source.refresh();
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
      const eventLabel = item.kind === "GENERAL" ? item.title : labels[item.kind];
      const isCritical = item.kind === "CRITICAL_ESCALATION";
      return (
        <Pressable
          style={({ pressed }) => [styles.item, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={`${unread ? "Unread" : "Read"}. ${isCritical ? "Critical alert. " : ""}${plate ? `${plate}. ` : ""}${eventLabel}. ${item.message}${item.scheduleId ? ". Open work order." : ""}`}
          onPress={() => {
            leaveNew(row.key);
            onOpen(item);
          }}
        >
          <EventIcon look={maintenanceLook(item.kind)} unread={unread} />
          <View style={styles.flex}>
            <View style={styles.titleLine}>
              {plate ? <Plate plate={plate} /> : null}
              <Text numberOfLines={1} style={[styles.event, unread && styles.eventUnread, isCritical && styles.criticalLabel]}>
                {eventLabel}
              </Text>
              <Text style={styles.when}>{time(item.createdAt, inNew)}</Text>
            </View>
            <Text numberOfLines={2} style={[styles.line, unread && styles.lineUnread]}>{item.message}</Text>
            {bothSystems ? <SystemTag system="VMMS" /> : null}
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
          accessibilityLabel={`${unread ? "Unread" : "Read"}. ${bothSystems ? "Repairs. " : ""}${group.ticket?.plate ?? ""} ${name}. ${latest.message}`}
          onPress={() => {
            leaveNew(row.key);
            vrms?.onOpen(group);
          }}
        >
          <EventIcon look={repairLook(latest.type)} unread={unread} />
          <View style={styles.flex}>
            <View style={styles.titleLine}>
              {group.ticket?.plate ? <Plate plate={group.ticket.plate} /> : null}
              <Text numberOfLines={1} style={[styles.event, unread && styles.eventUnread]}>{name}</Text>
              <Text style={styles.when}>{time(latest.createdAt, inNew)}</Text>
            </View>
            <Text numberOfLines={2} style={[styles.line, unread && styles.lineUnread]}>{latest.message}</Text>
            {tag ? <NowTag text={tag} /> : null}
            {bothSystems ? <SystemTag system="VRMS" /> : null}
          </View>
        </Pressable>
        {earlier > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: Boolean(open) }}
            accessibilityLabel={open ? "Hide earlier updates" : `Show ${earlierText}`}
            style={({ pressed }) => [styles.toggle, pressed && styles.pressed]}
            onPress={() => void toggleGroup(group)}
          >
            {/* S7: one label in one place; only the chevron turns, so nothing moves */}
            <Text style={styles.toggleText}>{earlierText}</Text>
            <View style={open ? styles.flipped : undefined}>
              <ChevronDown size={16} color={ui.navy} strokeWidth={2.2} />
            </View>
          </Pressable>
        ) : null}
        {open ? (
          <View style={styles.timeline}>
            {earlierItems.map((entry, index) => (
              <Pressable
                key={entry.id}
                accessibilityRole="button"
                style={({ pressed }) => [styles.step, pressed && styles.pressed]}
                onPress={() => {
                  leaveNew(row.key);
                  vrms?.onOpen(group);
                }}
              >
                <View style={styles.rail}>
                  <View style={[styles.dot, !entry.isRead && styles.dotUnread]} />
                  {index < earlierItems.length - 1 ? <View style={styles.line2} /> : null}
                </View>
                <View style={styles.stepBody}>
                  <View style={styles.titleLine}>
                    <Text numberOfLines={1} style={[styles.earlierEvent, !entry.isRead && styles.eventUnread]}>
                      {vrms ? vrms.eventName(entry.type, entry.title) : entry.title}
                    </Text>
                    <Text style={styles.when}>
                      {new Date(entry.createdAt).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                    </Text>
                  </View>
                  <Text style={styles.line}>{entry.message}</Text>
                </View>
              </Pressable>
            ))}
          </View>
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
      {fuel?.source.pending.length ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Fuel approvals. ${fuelText(fuel.source.pending.length)}`}
          onPress={fuel.onOpen}
          style={({ pressed }) => [styles.list, styles.fuelRow, pressed && styles.pressed]}
        >
          <EventIcon look={maintenanceLook("FUEL_ANOMALY")} unread={false} />
          <View style={styles.flex}>
            <Text style={styles.fuelTitle}>Fuel approvals</Text>
            <Text style={styles.line}>{fuelText(fuel.source.pending.length)}</Text>
          </View>
          <ChevronRight size={20} color={ui.muted} />
        </Pressable>
      ) : null}
      {fuel?.source.error && !offline ? <LoadError text="Fuel approvals didn't load" onRetry={() => void fuel.source.refresh()} /> : null}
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
      {sections.map((section) => {
        const id = section.kind === "new" ? "new" : section.title;
        const shut = folded.has(id);
        return (
          <View key={id}>
            <View style={styles.sectionHead}>
              {/* S5: the head folds its section; the count stays so a folded one still says what it holds */}
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: !shut }}
                accessibilityLabel={`${section.title}, ${section.rows.length} ${section.rows.length === 1 ? "update" : "updates"}. ${shut ? "Show" : "Hide"}`}
                onPress={() => toggleSection(id)}
                style={({ pressed }) => [styles.sectionToggle, pressed && styles.headPressed]}
              >
                <Text accessibilityRole="header" style={styles.sectionLabel}>{section.title}</Text>
                {section.kind === "new" || shut ? <Text style={styles.sectionCount}>{section.rows.length}</Text> : null}
                <View style={shut ? styles.pointRight : undefined}>
                  <ChevronDown size={16} color={ui.mutedStrong} strokeWidth={2.2} />
                </View>
              </Pressable>
              {section.kind === "new" && unreadCount > 0 ? markAll : null}
            </View>
            {shut ? null : (
              <View style={styles.list}>
                {section.rows.map((row, index) => (
                  <View key={row.key}>
                    {index > 0 ? <View style={styles.divider} /> : null}
                    {renderRow(row, section.kind === "new")}
                  </View>
                ))}
              </View>
            )}
          </View>
        );
      })}
      {/* One fixed height: a load that fails must not resize the list and start another */}
      {merged.hasMore && onLoadMore ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Load older notifications" onPress={() => void onLoadMore()} disabled={loadingMore} style={styles.older}>
          {loadingMore ? <ActivityIndicator color={ui.navy} /> : <Text style={styles.markAllText}>Load older</Text>}
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

const fuelText = (count: number) => (count === 1 ? "1 critical anomaly to acknowledge" : `${count} critical anomalies to acknowledge`);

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

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  container: { paddingBottom: 24, flexGrow: 1 },
  sectionHead: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, paddingLeft: 12, paddingRight: 12, marginTop: 6 },
  sectionToggle: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, paddingHorizontal: 8, borderRadius: radius.pill },
  headPressed: { backgroundColor: ui.softPress },
  pointRight: { transform: [{ rotate: "-90deg" }] },
  sectionLabel: { fontSize: 15, fontWeight: "600", color: ui.ink },
  sectionCount: { fontSize: 13, color: ui.mutedStrong },
  markAll: { marginLeft: "auto", flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, paddingHorizontal: 8 },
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
  nowTag: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 4, minHeight: 22, paddingHorizontal: 8, borderRadius: radius.pill, marginTop: 6 },
  nowTagText: { fontSize: 12, fontWeight: "600" },
  flipped: { transform: [{ rotate: "180deg" }] },
  earlierEvent: { flex: 1, fontSize: 14, fontWeight: "500", color: ui.inkSoft },
  toggle: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44, paddingLeft: 68, paddingRight: 16, marginTop: -8 },
  toggleText: { fontSize: 14, fontWeight: "600", color: ui.navy },
  timeline: { paddingBottom: 8 },
  step: { flexDirection: "row", gap: 12, paddingLeft: 32, paddingRight: 16 },
  stepBody: { flex: 1, minWidth: 0, paddingBottom: 12 },
  rail: { width: 24, alignItems: "center" },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 5, backgroundColor: ui.card, borderWidth: 2, borderColor: ui.muted },
  dotUnread: { borderColor: ui.navy, backgroundColor: ui.navy },
  line2: { flex: 1, width: 2, marginTop: 2, backgroundColor: ui.hairline },
  older: { height: 48, alignItems: "center", justifyContent: "center", marginTop: 8 },
  criticalLabel: { color: "#991b1b" },
  fuelRow: { flexDirection: "row", alignItems: "center", gap: 12, padding: 16, marginTop: 8 },
  fuelTitle: { fontSize: 15, fontWeight: "700", color: ui.ink },
});

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronRight } from "lucide-react-native";
import { SystemTag } from "../components/SystemTag";
import NetInfo from "@react-native-community/netinfo";
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { getMaintenanceSchedules } from "../database/database";
import type { MaintenanceSchedule } from "../database/tables";
import type { AuthenticatedUser } from "../services/AuthService";
import { SyncService, type SyncResult } from "../services/SyncService";
import {
  buildTodayRows,
  chiefSummary,
  syncPill,
  todayWhen,
  vmmsTodaySchedules,
  type TodayBand,
  type TodayRow,
  type VrmsTodaySource,
} from "../services/todayList";
import { DashboardMaintenance } from "./DashboardMaintenance";
import type { DashboardWorkOrderFilter } from "./workOrderDashboardFilter";

interface DashboardScreenProps {
  user: AuthenticatedUser;
  syncService: SyncService;
  onLogout: () => Promise<void>;
  onLoadingChange?: (loading: boolean) => void;
  onOpenWorkOrders: (filter: DashboardWorkOrderFilter) => void;
  /** AC-35: a Today row for a VMMS work order opens it. */
  onOpenWorkOrder?: (scheduleId: string) => void;
  /** AC-35: the Repairs part of Today, for a person who also holds VRMS. */
  repairs?: { today: VrmsTodaySource; onOpenTicket: (ticketId: string) => void; onOpenToCheck: () => void };
}

export function DashboardScreen({
  user,
  syncService,
  onLogout,
  onLoadingChange,
  onOpenWorkOrders,
  onOpenWorkOrder,
  repairs,
}: DashboardScreenProps) {
  const [schedules, setSchedules] = useState<MaintenanceSchedule[]>([]);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [syncState, setSyncState] = useState<
    "starting" | "online" | "offline" | "error"
  >("starting");
  const [error, setError] = useState<string | null>(null);
  const role = user.roles.find((item) => item.system === "VMMS")?.role;
  const accessRole = role === "CHIEF_MECHANIC" ? "chiefMechanic" : "mechanic";
  const todayRows = useMemo(
    () => buildTodayRows(repairs?.today.items ?? [], vmmsTodaySchedules(schedules, user.id, accessRole)),
    [repairs?.today.items, schedules, user.id, accessRole],
  );
  // AC-35: the Offline pill follows the connection live, and "Last synced" ages by the minute
  const [netOffline, setNetOffline] = useState(false);
  const [minute, setMinute] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setMinute((n) => n + 1), 60_000);
    return () => clearInterval(timer);
  }, []);
  const pill = useMemo(
    () => syncPill(netOffline ? "offline" : syncState, lastSync, new Date()),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- minute re-reads the clock
    [netOffline, syncState, lastSync, minute],
  );
  const chiefLine = chiefSummary(repairs?.today.chief ?? null);

  const loadCache = useCallback(async () => {
    const cachedSchedules = await getMaintenanceSchedules();
    setSchedules(cachedSchedules.filter((schedule) => {
      if (accessRole === "chiefMechanic") return schedule.chiefMechanicId === user.id;
      if (accessRole === "mechanic") return schedule.assignedMechanicId === user.id;
      return false;
    }));
  }, [accessRole, user.id]);

  const applySyncResult = useCallback(
    async (result: SyncResult) => {
      setSyncState(result.status === "offline" ? "offline" : "online");
      setLastSync(result.synchronizedAt);
      setError(null);
      await loadCache();
    },
    [loadCache],
  );

  const synchronize = useCallback(async (fromPullToRefresh = false) => {
    onLoadingChange?.(true);
    if (fromPullToRefresh) setPullRefreshing(true);
    try {
      await applySyncResult(await syncService.sync());
    } catch (syncError) {
      setSyncState("error");
      setError(
        syncError instanceof Error
          ? syncError.message
          : "Synchronization failed.",
      );
      await loadCache();
    } finally {
      onLoadingChange?.(false);
      setPullRefreshing(false);
    }
  }, [applySyncResult, loadCache, onLoadingChange, syncService]);

  useEffect(() => {
    let wasOffline = false;
    return NetInfo.addEventListener((state) => {
      const offline = state?.isConnected === false || state?.isInternetReachable === false;
      setNetOffline(offline);
      // Back online: sync at once instead of waiting for a pull
      if (wasOffline && !offline) void synchronize();
      wasOffline = offline;
    });
  }, [synchronize]);
  useEffect(() => {
    // Show cached data immediately while the sync request runs.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadCache();
    const unsubscribeSync = syncService.subscribe(
      (result) => void applySyncResult(result),
    );
    void synchronize();
    return () => {
      unsubscribeSync();
    };
  }, [applySyncResult, loadCache, syncService, synchronize]);

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={pullRefreshing}
          onRefresh={() => void synchronize(true)}
          colors={["#1a1f6e", "#d4a93f"]}
          tintColor="#1a1f6e"
          progressBackgroundColor="#ffffff"
        />
      }
    >
      <View style={styles.header}>
        {/* AC-35: the Offline pill sits in the tab title row (every tab); here "Last synced" and a
            failed sync while online */}
        <View style={styles.syncLine}>
          {pill.lastSynced ? <Text style={styles.timestamp}>{pill.lastSynced}</Text> : null}
          {!netOffline && syncState === "error" ? <Text style={styles.timestamp}>· Sync failed</Text> : null}
        </View>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <View style={styles.todaySection}>
          <Text style={styles.sectionTitle}>Today</Text>
          {repairs?.today.error ? (
            <View style={styles.retryLine}>
              <Text style={[styles.error, styles.flexOne]}>Repairs didn&apos;t load.</Text>
              <Pressable accessibilityRole="button" onPress={repairs.today.retry} hitSlop={8}>
                <Text style={styles.retryText}>Retry</Text>
              </Pressable>
            </View>
          ) : null}
          {chiefLine && repairs ? (
            <View style={styles.todayList}>
              <TodayItem title={chiefLine} line="Waiting for you in Repairs" onPress={repairs.onOpenToCheck} />
            </View>
          ) : null}
          {/* Plain band headers and text; only lateness is red, no coloured dots */}
          {([0, 1, 2] as TodayBand[]).map((band) => {
            const rows = todayRows.filter((row) => row.band === band);
            if (!rows.length) return null;
            return (
              <View key={band} style={styles.todayBand}>
                <Text style={styles.bandHeader}>{BAND_TEXT[band]}</Text>
                <View style={styles.todayList}>
                  {rows.map((row) => (
                    <TodayRowView key={row.key} row={row} onOpenTicket={repairs?.onOpenTicket} onOpenWorkOrder={onOpenWorkOrder} />
                  ))}
                </View>
              </View>
            );
          })}
          {!todayRows.length && !chiefLine ? (
            <View style={styles.todayList}>
              <Text style={styles.todayEmpty}>Nothing late or due today.</Text>
            </View>
          ) : null}
        </View>
        <DashboardMaintenance schedules={schedules} chief={accessRole === "chiefMechanic"} onOpenWorkOrders={onOpenWorkOrders} />
      </View>
    </ScrollView>
  );
}

const BAND_TEXT = ["Late", "Due today", "In progress"] as const;

function TodayRowView({
  row,
  onOpenTicket,
  onOpenWorkOrder,
}: {
  row: TodayRow;
  onOpenTicket?: (ticketId: string) => void;
  onOpenWorkOrder?: (scheduleId: string) => void;
}) {
  const when = todayWhen(row.band, row.at, new Date());
  if (row.system === "VRMS") {
    return (
      <TodayItem
        kind="Repair"
        plate={row.item.plate}
        title={row.item.issue}
        line={row.item.sentBack ? `Sent back · ${when.text}` : when.text}
        late={when.late}
        onPress={() => onOpenTicket?.(row.item.ticketId)}
      />
    );
  }
  return (
    <TodayItem
      kind="Maintenance"
      title={row.schedule.title}
      line={when.text}
      late={when.late}
      onPress={() => onOpenWorkOrder?.(row.schedule.id)}
    />
  );
}

function TodayItem({
  kind,
  plate,
  title,
  line,
  late,
  onPress,
}: {
  kind?: "Repair" | "Maintenance";
  plate?: string;
  title: string;
  line: string;
  late?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${kind ?? ""} ${plate ?? ""} ${title}. ${line}`}
      onPress={onPress}
      style={({ pressed }) => [styles.todayItem, pressed && styles.todayPressed]}
    >
      <View style={styles.flexOne}>
        <Text numberOfLines={1} style={styles.todayTitle}>
          {plate ? <Text style={styles.todayPlate}>{plate}  </Text> : null}
          {title}
        </Text>
        {kind ? (
          <SystemTag system={kind === "Repair" ? "VRMS" : "VMMS"} extra={line} late={late} />
        ) : (
          <Text numberOfLines={1} style={styles.todayLine}>{line}</Text>
        )}
      </View>
      <ChevronRight size={18} color="#94a3b8" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flexOne: { flex: 1, minWidth: 0 },
  syncLine: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 20 },
  todaySection: { gap: 8 },
  todayList: { backgroundColor: "#ffffff", borderRadius: 14, overflow: "hidden" },
  todayItem: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 12, minHeight: 60, borderBottomWidth: 1, borderBottomColor: "#eef0f5" },
  todayPressed: { backgroundColor: "#f8fafc" },
  todayPlate: { fontWeight: "700", color: "#0f172a" },
  todayBand: { gap: 6 },
  bandHeader: { fontSize: 13, fontWeight: "700", color: "#475569", textTransform: "uppercase", letterSpacing: 0.4, paddingHorizontal: 4 },
  todayTitle: { fontSize: 15, fontWeight: "600", color: "#0f172a" },
  todayLate: { color: "#b42318", fontWeight: "600" },
  todayLine: { fontSize: 13, color: "#64748b", marginTop: 2 },
  todayEmpty: { padding: 16, color: "#64748b" },
  retryLine: { flexDirection: "row", alignItems: "center", gap: 12 },
  retryText: { color: "#1a1f6e", fontWeight: "700" },
  content: {
    padding: 18,
    paddingBottom: 40,
    backgroundColor: "#f1f5f9",
    flexGrow: 1,
  },
  header: { gap: 16 },
  titleRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
  },
  title: { fontSize: 24, fontWeight: "700", color: "#0d0d0d" },
  subtitle: { color: "#64748b", marginTop: 2 },
  logout: { color: "#1a1f6e", fontWeight: "600", padding: 6 },
  status: {
    padding: 14,
    borderRadius: 10,
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#e2e8f0",
  },
  statusError: { backgroundColor: "#fef2f2" },
  statusText: { color: "#0d0d0d", fontWeight: "600" },
  timestamp: { color: "#64748b", fontSize: 12, marginTop: 4 },
  error: { color: "#ef4444", fontSize: 12, marginTop: 4 },
  sectionTitle: { fontSize: 18, fontWeight: "700", color: "#0d0d0d" },
});

import { useCallback, useEffect, useMemo, useState } from "react";
import { LoadError } from "../components/LoadError";
import { useWorkOrderPlates } from "../services/useWorkOrderPlates";
import { TodaySection } from "./TodaySection";
import NetInfo from "@react-native-community/netinfo";
import {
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
  syncPill,
  vmmsTodaySchedules,
  type VrmsTodaySource,
} from "../services/todayList";
import { DashboardMaintenance } from "./DashboardMaintenance";
import { loadWorkOrdersFromCache, type WorkOrder } from "./workOrderModel";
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
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [syncState, setSyncState] = useState<
    "starting" | "online" | "offline" | "error"
  >("starting");
  const [error, setError] = useState<string | null>(null);
  const role = user.roles.find((item) => item.system === "VMMS")?.role;
  const accessRole = role === "CHIEF_MECHANIC" ? "chiefMechanic" : "mechanic";
  const todayRows = useMemo(
    () => {
      // Use the same date/odometer-derived status shown in the Maintenance list. The raw
      // cached schedule can still say UPCOMING or DUE after its local work-order status is Overdue.
      const resolvedStatuses = new Map<string, string>(workOrders.map((order) => [order.id, order.status]));
      const todaySchedules = vmmsTodaySchedules(schedules, user.id, accessRole, resolvedStatuses);
      return buildTodayRows(repairs?.today.items ?? [], todaySchedules);
    },
    [repairs?.today.items, schedules, workOrders, user.id, accessRole],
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
  const plates = useWorkOrderPlates(true, schedules);

  const loadCache = useCallback(async () => {
    const cachedSchedules = await getMaintenanceSchedules();
    const assignedSchedules = cachedSchedules.filter((schedule) => {
      if (accessRole === "chiefMechanic") return schedule.chiefMechanicId === user.id;
      if (accessRole === "mechanic") return schedule.assignedMechanicId === user.id;
      return false;
    });
    setSchedules(assignedSchedules);
    setWorkOrders(await loadWorkOrdersFromCache(assignedSchedules));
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
      // Keep the assigned work-order list usable when a separate vehicle or checklist
      // request failed during the full snapshot. This narrow sync updates schedules alone
      // whenever their referenced vehicle and checklist are already cached.
      try {
        await syncService.syncWorkOrders();
      } catch {
        // The full-sync warning remains visible; keep using the saved cache.
      }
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
        {/* AC-35: the Offline pill sits in the tab title row (every tab); here "Last synced" */}
        {pill.lastSynced ? (
          <Text style={styles.timestamp}>{netOffline ? `${pill.lastSynced}. Changes send when you're back.` : pill.lastSynced}</Text>
        ) : null}
        {error && !netOffline ? (
          <View style={styles.syncError}>
            <LoadError text="Some maintenance data didn't sync." onRetry={() => void synchronize()} />
          </View>
        ) : null}
        <TodaySection rows={todayRows} plates={plates} repairs={repairs} onOpenWorkOrder={onOpenWorkOrder} />
        <DashboardMaintenance workOrders={workOrders} chief={accessRole === "chiefMechanic"} onOpenWorkOrders={onOpenWorkOrders} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  // The errors carry their own 16 side margin
  syncError: { marginHorizontal: -16 },
  content: {
    padding: 16,
    paddingBottom: 40,
    backgroundColor: "#f2f4f8",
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

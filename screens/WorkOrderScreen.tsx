import { useIsFocused, useNavigation } from "@react-navigation/native";
import { CheckCircle2, SearchX, SlidersHorizontal, Wrench, X } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { AppState, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import type { AuthenticatedUser, MobileAccessRole } from "../services/AuthService";
import type { SyncService } from "../services/SyncService";

import {
  Button,
  Divider,
  EmptyState,
  Plate,
  PriorityTag,
  Row,
  SkeletonRows,
  StepRing,
  UnderlineTabs,
} from "../vrms/ui/primitives";
import { Sheet, type SheetHandle } from "../vrms/ui/Sheet";
import { TOUCH, radius, type, ui } from "../vrms/ui/tokens";
import {
  dashboardWorkOrderStatuses,
  matchesWorkOrderDashboardFilter,
  type DashboardWorkOrderFilter,
} from "./workOrderDashboardFilter";
import { WORK_ORDER_ROUTE, type WorkOrderRouteParams } from "./workOrderDeps";
import { checklistCount, priorityTag, statusText } from "./workOrderLook";
import { loadWorkOrdersFromCache, type WorkOrder } from "./workOrderModel";
import { sortWorkOrdersForQueue } from "./workOrderPriority";
import { isAwaitingChiefReview } from "./workOrderReview";
import { notify } from "../components/notify";

interface WorkOrderScreenProps {
  accessRole: MobileAccessRole;
  user: AuthenticatedUser;
  initialDashboardFilter?: DashboardWorkOrderFilter | null;
  syncService?: SyncService;
  onLoadingChange?: (loading: boolean) => void;
}

type ListNavigation = { navigate: (name: typeof WORK_ORDER_ROUTE, params: WorkOrderRouteParams) => void };
type ChiefTab = "review" | "monitoring";

const PRIORITIES = ["HIGH", "MEDIUM", "LOW"];
const STATUS_TABS = [
  { key: "All", filter: null },
  { key: "Overdue", filter: "Overdue" },
  { key: "In-progress", filter: "In-progress" },
  { key: "Due", filter: "Due" },
  { key: "Upcoming", filter: "Upcoming" },
  { key: "Done", filter: "Done" },
  { key: "Completed", filter: "Completed" },
  { key: "Returned", filter: "Returned" },
] as const;
const sentence = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();

// The Maintenance list, drawn like the Repairs list (VRMS spec 0035 child 0002, row 76): one card
// of rows in the queue's order, the chief's two tabs, and every filter in one sheet. Search is the
// button in the tab's title row. A row pushes the work order screen onto this tab's stack, so back
// returns here with the list's place and filters kept.
export function WorkOrderScreen({ accessRole, user, initialDashboardFilter, syncService, onLoadingChange }: WorkOrderScreenProps) {
  const navigation = useNavigation<ListNavigation>();
  const isFocused = useIsFocused();
  const filterSheet = useRef<SheetHandle>(null);
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [statusFilter, setStatusFilter] = useState<string | null>(initialDashboardFilter?.status ?? null);
  const [mechanicFilter, setMechanicFilter] = useState<{ id: string; name: string } | null>(
    initialDashboardFilter?.mechanicId
      ? { id: initialDashboardFilter.mechanicId, name: initialDashboardFilter.mechanicName ?? "One mechanic" }
      : null,
  );
  const [typeFilter, setTypeFilter] = useState<string | null>(null);
  const [priorityFilter, setPriorityFilter] = useState<string | null>(null);
  const [pickedTab, setPickedTab] = useState<ChiefTab | null>(null);
  const isChief = accessRole === "chiefMechanic";

  const refreshWorkOrders = () => {
    if (isLoading || pullRefreshing) return;
    setPullRefreshing(true);
    const reloadFromCache = () => setReloadVersion((version) => version + 1);
    if (!syncService) {
      reloadFromCache();
      return;
    }
    void syncService
      .sync()
      .then((result) => {
        if (result.status === "offline") notify({ kind: "queued", title: "You're offline", sub: "Showing the work orders saved on this phone." });
      })
      .catch(() =>
        notify({ kind: "err", title: "Couldn't refresh", sub: "Showing the work orders saved on this phone. Pull down to try again." }),
      )
      .finally(reloadFromCache);
  };

  useEffect(() => {
    onLoadingChange?.(isLoading);
    return () => onLoadingChange?.(false);
  }, [isLoading, onLoadingChange]);

  useEffect(() => {
    let mounted = true;

    const showCache = async () => {
      const cached = await loadWorkOrdersFromCache();
      if (mounted) setWorkOrders(cached);
    };

    async function load(): Promise<void> {
      try {
        // The saved copy first, so the list never waits for the network
        await showCache();
        if (syncService && reloadVersion === 0 && mounted) {
          await syncService.sync();
          await showCache();
        }
      } catch (error) {
        console.error("[WorkOrderScreen] Failed to load work orders", error);
      } finally {
        if (mounted) {
          setIsLoading(false);
          setPullRefreshing(false);
        }
      }
    }

    void load();
    return () => {
      mounted = false;
    };
  }, [syncService, accessRole, user.id, reloadVersion]);

  const hasShown = useRef(false);
  useEffect(() => {
    // B10: the list on screen follows any sync, and asks for the work orders alone when it or the
    // app comes back. VMMS tells no one when a mechanic submits, so the chief's list also asks each minute.
    if (!isFocused) return;
    const reload = () => setReloadVersion((version) => version + 1);
    const returned = hasShown.current;
    hasShown.current = true;
    // Back from a work order: the saved copy first, so its saves show in the list at once
    if (returned) reload();
    if (!syncService) return;
    const refresh = () => {
      if (AppState.currentState !== "active") return;
      void syncService.syncWorkOrders().then(reload).catch((error) =>
        console.warn("[WorkOrderScreen] Work order refresh failed", error instanceof Error ? error.message : error));
    };
    // The first time, the load above already syncs
    if (returned) refresh();
    const unsubscribe = syncService.subscribe(reload);
    const resumed = AppState.addEventListener("change", refresh);
    const timer = isChief ? setInterval(refresh, 60_000) : null;
    return () => {
      unsubscribe();
      resumed.remove();
      if (timer) clearInterval(timer);
    };
  }, [isChief, syncService, isFocused]);

  const supervised = workOrders.filter((order) => order.chiefMechanicId === user.id);
  const toReview = workOrders.filter((order) => isAwaitingChiefReview(order, user.id));
  const tab: ChiefTab =
    pickedTab ??
    (initialDashboardFilter
      ? initialDashboardFilter.status === "Awaiting Review" ? "review" : "monitoring"
      : toReview.length > 0 ? "review" : "monitoring");
  const reviewing = isChief && tab === "review";
  const visible = isChief
    ? reviewing ? toReview : supervised
    : workOrders.filter((order) => order.assignedMechanicId === user.id);

  const filtered = sortWorkOrdersForQueue(
    visible.filter(
      (order) =>
        matchesWorkOrderDashboardFilter(order, statusFilter, mechanicFilter?.id ?? null) &&
        (!typeFilter || order.maintenanceType === typeFilter) &&
        (!priorityFilter || order.priority === priorityFilter),
    ),
    statusFilter === null,
  );
  const selectedStatusTab = statusFilter === "Awaiting Review"
    ? "Done"
    : statusFilter ?? "All";
  const filterCount = [statusFilter, mechanicFilter, typeFilter, priorityFilter].filter(Boolean).length;
  const clearFilters = () => {
    setStatusFilter(null);
    setMechanicFilter(null);
    setTypeFilter(null);
    setPriorityFilter(null);
  };

  // The Dashboard's statuses already group the rest (Returned holds sent back and sent to repair)
  const statusOptions = [
    ...dashboardWorkOrderStatuses,
    ...(visible.some((order) => order.status === "Cancelled") ? ["Cancelled"] : []),
  ];
  const typeOptions = [...new Set(visible.map((order) => order.maintenanceType))].sort();
  const countText = `${filtered.length} ${filtered.length === 1 ? "work order" : "work orders"}`;

  return (
    <View style={styles.page}>
      {isChief ? (
        <UnderlineTabs
          tabs={[
            { key: "review" as const, label: "Needs review", count: toReview.length },
            { key: "monitoring" as const, label: "All supervised", count: supervised.length },
          ]}
          current={tab}
          onChange={setPickedTab}
        />
      ) : null}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.statusTabScroller}
        contentContainerStyle={styles.statusTabs}
        accessibilityRole="tablist"
      >
        {STATUS_TABS.map(({ key, filter }) => {
          const selected = selectedStatusTab === key;
          return (
            <Pressable
              key={key}
              onPress={() => setStatusFilter(filter)}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              style={({ pressed }) => [styles.statusTab, selected && styles.statusTabOn, pressed && styles.pressed]}
            >
              <Text style={[styles.statusTabText, selected && styles.statusTabTextOn]} maxFontSizeMultiplier={1.3}>
                {key}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <FlatList
        data={filtered}
        keyExtractor={(order) => order.id}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={pullRefreshing} onRefresh={refreshWorkOrders} colors={[ui.navy]} tintColor={ui.navy} />}
        ListHeaderComponent={
          <View style={styles.tools}>
            <Text style={[type.cap, styles.flex]}>{visible.length > 0 ? countText : ""}</Text>
            {mechanicFilter ? (
              <Pressable
                onPress={() => setMechanicFilter(null)}
                accessibilityRole="button"
                accessibilityLabel={`Stop showing only ${mechanicFilter.name}`}
                hitSlop={4}
                style={({ pressed }) => [styles.tool, styles.mechanic, pressed && styles.pressed]}
              >
                <Text style={[styles.toolText, styles.shrink]} numberOfLines={1}>{mechanicFilter.name}</Text>
                <X size={16} color={ui.navy} strokeWidth={2.2} />
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => filterSheet.current?.open()}
              accessibilityRole="button"
              accessibilityLabel={filterCount > 0 ? `Filters, ${filterCount} on` : "Filters"}
              hitSlop={4}
              style={({ pressed }) => [styles.tool, filterCount > 0 && styles.toolOn, pressed && styles.pressed]}
            >
              <SlidersHorizontal size={16} color={ui.navy} strokeWidth={2.2} />
              <Text style={styles.toolText}>{filterCount > 0 ? `Filters · ${filterCount}` : "Filters"}</Text>
            </Pressable>
          </View>
        }
        renderItem={({ item, index }) => (
          <View style={[styles.item, index === 0 && styles.first, index === filtered.length - 1 && styles.last]}>
            {index > 0 ? <Divider /> : null}
            <WorkOrderRow
              order={item}
              chief={isChief}
              reviewing={reviewing}
              onPress={() => navigation.navigate(WORK_ORDER_ROUTE, { workOrderId: item.id })}
            />
          </View>
        )}
        ListEmptyComponent={
          isLoading ? (
            <SkeletonRows />
          ) : filterCount > 0 ? (
            <>
              <EmptyState icon={SearchX} title="No matching work orders" />
              <Button label="Clear filters" tone="line" style={styles.clear} onPress={clearFilters} />
            </>
          ) : reviewing ? (
            <EmptyState icon={CheckCircle2} title="You're all caught up" body="Work your mechanics submit for review shows here." />
          ) : (
            <EmptyState
              icon={Wrench}
              title={isChief ? "No supervised work orders yet" : "No assigned work orders"}
              body={isChief ? "Work orders you supervise show here." : "When a work order is assigned to you, it shows here."}
            />
          )
        }
      />

      <Sheet
        ref={filterSheet}
        title="Filters"
        footer={
          <View style={styles.sheetButtons}>
            <Button label="Clear" tone="soft" disabled={filterCount === 0} onPress={clearFilters} style={styles.flex} />
            <Button label={`Show ${countText}`} onPress={() => filterSheet.current?.close()} style={styles.show} />
          </View>
        }
      >
        <FilterGroup label="Status" options={statusOptions} text={sentence} selected={statusFilter} onSelect={setStatusFilter} />
        <FilterGroup label="Maintenance type" options={typeOptions} selected={typeFilter} onSelect={setTypeFilter} />
        <FilterGroup label="Priority" options={PRIORITIES} text={sentence} selected={priorityFilter} onSelect={setPriorityFilter} />
      </Sheet>
    </View>
  );
}

export function WorkOrderRow({ order, chief, reviewing = false, onPress }: { order: WorkOrder; chief: boolean; reviewing?: boolean; onPress: () => void }) {
  const { done, total } = checklistCount(order);
  const facts = [order.number, chief ? order.mechanic : null];
  return (
    <Row
      label={`${reviewing ? "Review" : "Open"} work order ${order.number}, ${order.plate}, ${order.maintenanceType}, ${statusText(order.status)}, ${sentence(order.priority)} priority`}
      onPress={onPress}
    >
      <StepRing ticked={done} total={total} />
      <View style={styles.middle}>
        <View style={styles.top}>
          <Plate plate={order.plate} />
          <PriorityTag label={priorityTag(order.priority)} />
          <WorkOrderStatusTag status={order.status} />
        </View>
        <Text style={styles.task} numberOfLines={2}>{order.maintenanceType}</Text>
        <Text style={styles.facts} numberOfLines={1}>{facts.filter(Boolean).join(" · ")}</Text>
      </View>
    </Row>
  );
}

function WorkOrderStatusTag({ status }: { status: WorkOrder["status"] }) {
  const colors = workOrderStatusColors(status);
  return (
    <View style={[styles.statusBadge, { backgroundColor: colors.backgroundColor }]}>
      <Text style={[styles.statusBadgeText, { color: colors.color }]} maxFontSizeMultiplier={1.2}>
        {statusText(status)}
      </Text>
    </View>
  );
}

function workOrderStatusColors(status: WorkOrder["status"]): { backgroundColor: string; color: string } {
  switch (status) {
    case "Overdue":
      return { backgroundColor: ui.lateBg, color: ui.lateFg };
    case "In Progress":
      return { backgroundColor: "#e8f1fe", color: "#175cd3" };
    case "Due":
      return { backgroundColor: ui.soonBg, color: ui.soonFg };
    case "Done":
    case "For Verification":
      return { backgroundColor: "#f3e8ff", color: "#6b21a8" };
    case "Completed":
      return { backgroundColor: "#dcfce7", color: "#166534" };
    case "Rejected":
    case "Returned":
    case "For Repair":
      return { backgroundColor: ui.soonBg, color: ui.soonFg };
    case "Upcoming":
    case "Cancelled":
      return { backgroundColor: ui.soft, color: ui.body };
  }
}

/** One filter as chips; tapping the picked chip clears it. */
function FilterGroup({
  label,
  options,
  selected,
  onSelect,
  text = (value) => value,
}: {
  label: string;
  options: string[];
  selected: string | null;
  onSelect: (value: string | null) => void;
  text?: (value: string) => string;
}) {
  if (options.length === 0) return null;
  return (
    <View>
      <Text style={styles.groupLabel}>{label}</Text>
      <View style={styles.chips}>
        {options.map((option) => {
          const on = option === selected;
          return (
            <Pressable
              key={option}
              onPress={() => onSelect(on ? null : option)}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              style={({ pressed }) => [styles.chip, on && styles.chipOn, pressed && styles.pressed]}
            >
              <Text style={[styles.chipText, on && styles.chipTextOn]} maxFontSizeMultiplier={1.3}>{text(option)}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: ui.page },
  statusTabScroller: { height: TOUCH + 4, flexGrow: 0, flexShrink: 0 },
  statusTabs: { minWidth: "100%", alignItems: "flex-start", paddingHorizontal: 20, borderBottomWidth: 1, borderBottomColor: ui.tabLine, backgroundColor: ui.page },
  statusTab: { minHeight: TOUCH + 4, marginRight: 22, justifyContent: "center", borderBottomWidth: 3, borderBottomColor: "transparent" },
  statusTabOn: { borderBottomColor: ui.navy },
  statusTabText: { fontSize: 14, fontWeight: "500", color: ui.muted, includeFontPadding: false },
  statusTabTextOn: { fontWeight: "700", color: ui.ink },
  flex: { flex: 1 },
  shrink: { flexShrink: 1 },
  pressed: { opacity: 0.7 },
  content: { flexGrow: 1, paddingBottom: 32 },
  tools: { flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 20, paddingRight: 16, paddingVertical: 8 },
  tool: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: ui.chip },
  toolOn: { backgroundColor: ui.navyTint },
  toolText: { fontSize: 14, fontWeight: "600", color: ui.navy },
  mechanic: { maxWidth: 160, backgroundColor: ui.navyTint },
  item: { marginHorizontal: 16, backgroundColor: ui.card, overflow: "hidden" },
  first: { borderTopLeftRadius: radius.card, borderTopRightRadius: radius.card },
  last: { borderBottomLeftRadius: radius.card, borderBottomRightRadius: radius.card },
  middle: { flex: 1, minWidth: 0 },
  top: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  statusBadge: { minHeight: 24, justifyContent: "center", paddingHorizontal: 9, borderRadius: radius.pill },
  statusBadgeText: { fontSize: 11, fontWeight: "700", includeFontPadding: false },
  task: { fontSize: 14, color: ui.body, marginTop: 2 },
  facts: { fontSize: 13, color: ui.muted, marginTop: 2 },
  clear: { alignSelf: "center", minWidth: 160 },
  groupLabel: { fontSize: 13, fontWeight: "600", color: ui.mutedStrong, marginBottom: 8 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { minHeight: TOUCH, paddingHorizontal: 16, borderRadius: radius.pill, borderWidth: 1, borderColor: ui.trackerIdle, backgroundColor: ui.card, justifyContent: "center" },
  chipOn: { backgroundColor: ui.navy, borderColor: ui.navy },
  chipText: { fontSize: 14, fontWeight: "600", color: ui.inkSoft },
  chipTextOn: { color: "#ffffff" },
  sheetButtons: { flexDirection: "row", gap: 10 },
  show: { flex: 2 },
});

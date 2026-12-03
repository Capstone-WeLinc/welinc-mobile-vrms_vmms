import {
  workOrderStatusColors,
  workOrderStatusTextColors,
} from "./workOrderStatusColors";
import { isAwaitingChiefReview } from "./workOrderReview";
import { sortWorkOrdersForQueue } from "./workOrderPriority";
import {
  dashboardWorkOrderStatuses,
  matchesWorkOrderDashboardFilter,
  type DashboardWorkOrderFilter,
} from "./workOrderDashboardFilter";
import { MobilePageHeader } from "../components/MobilePageHeader";
import { MaintenanceStatusLegend } from "../components/MaintenanceStatusLegend";
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import Svg, { Path } from "react-native-svg";

import type { SyncService } from "../services/SyncService";
import type { AuthenticatedUser, MobileAccessRole } from "../services/AuthService";
import { useSearchHistory } from "../services/useSearchHistory";

import { useIsFocused, useNavigation } from "@react-navigation/native";
import { WORK_ORDER_ROUTE, type WorkOrderRouteParams } from "./workOrderDeps";
import { loadWorkOrdersFromCache, type WorkOrder, type WorkOrderStatus } from "./workOrderModel";

interface WorkOrderScreenProps {
  accessRole: MobileAccessRole;
  user: AuthenticatedUser;
  /** A work order to open on top of the list (a notification or a Dashboard row). */
  initialOrderId?: string | null;
  /** No longer used: the open work order is a stack screen now (kept until App.tsx drops it). */
  initialSelectedOrderId?: string | null;
  initialDashboardFilter?: DashboardWorkOrderFilter | null;
  /** No longer used, see initialSelectedOrderId. */
  onSelectedOrderChange?: (orderId: string | null) => void;
  syncService?: SyncService;
  onLoadingChange?: (loading: boolean) => void;
}

type ListNavigation = { navigate: (name: typeof WORK_ORDER_ROUTE, params: WorkOrderRouteParams) => void };

// The Maintenance list. A row pushes the work order screen (WorkOrderDetailScreen) onto this
// tab's stack, so back returns here with the list's place and filters kept (VRMS spec 0035
// child 0002, row 76, qa 2 and 8).
export function WorkOrderScreen({ accessRole, user, initialOrderId, initialDashboardFilter, syncService, onLoadingChange }: WorkOrderScreenProps) {
  const navigation = useNavigation<ListNavigation>();
  const isFocused = useIsFocused();
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshNotice, setRefreshNotice] = useState<string | null>(null);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const searchHistory = useSearchHistory(user.id, "work-orders");
  const [recentSearchesExpanded, setRecentSearchesExpanded] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [openFilterMenu, setOpenFilterMenu] = useState<"status" | "type" | "priority" | null>(null);
  const [statusFilter, setStatusFilter] = useState<string | null>(
    initialDashboardFilter?.status ?? null,
  );
  const [mechanicFilterId, setMechanicFilterId] = useState<string | null>(
    initialDashboardFilter?.mechanicId ?? null,
  );
  const [mechanicFilterName, setMechanicFilterName] = useState<string | null>(
    initialDashboardFilter?.mechanicName ?? null,
  );
  const [typeFilter, setTypeFilter] = useState<string | null>(null);
  const [priorityFilter, setPriorityFilter] = useState<string | null>(null);
  const [chiefQueueMode, setChiefQueueMode] = useState<"monitoring" | "review" | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const refreshWorkOrders = () => {
    if (isLoading || pullRefreshing) return;
    setRefreshNotice(null);
    setPullRefreshing(true);
    onLoadingChange?.(true);
    const reloadFromCache = () => setReloadVersion((version) => version + 1);
    if (syncService) {
      void syncService.sync()
        .then(result => {
          if (result.status === "offline") setRefreshNotice("Offline. Showing saved work orders.");
        })
        .catch(() => setRefreshNotice("Refresh failed. Showing saved work orders. Pull down to retry."))
        .finally(reloadFromCache);
    } else {
      reloadFromCache();
    }
  };

  const refreshControl = <RefreshControl refreshing={pullRefreshing} onRefresh={refreshWorkOrders} colors={["#1a1f6e", "#d4a93f"]} tintColor="#1a1f6e" progressBackgroundColor="#ffffff" />;
  const refreshFeedback = refreshNotice ? (
    <Text accessibilityRole="alert" style={{ color: "#854d0e", paddingVertical: 8 }}>{refreshNotice}</Text>
  ) : null;

  useEffect(() => {
    onLoadingChange?.(isLoading);
    return () => onLoadingChange?.(false);
  }, [isLoading, onLoadingChange]);

  useEffect(() => {
    let mounted = true;

    async function loadWorkOrders(): Promise<void> {
      setIsLoading(true);
      try {
        if (syncService && reloadVersion === 0) {
          await syncService.sync();
        }
        if (!mounted) return;
        const converted = await loadWorkOrdersFromCache();
        if (!mounted) return;
        setWorkOrders(converted);
      } catch (error) {
        console.error("[WorkOrderScreen] Failed to load work orders", error);
      } finally {
        if (mounted) {
          setIsLoading(false);
          setPullRefreshing(false);
          onLoadingChange?.(false);
        }
      }
    }

    void loadWorkOrders();
    return () => {
      mounted = false;
    };
  }, [syncService, accessRole, user.id, reloadVersion, onLoadingChange]);

  // A notification or a Dashboard row opens its work order on top of the list, once
  const openedInitial = useRef<string | null>(null);
  useEffect(() => {
    if (!initialOrderId || openedInitial.current === initialOrderId) return;
    openedInitial.current = initialOrderId;
    navigation.navigate(WORK_ORDER_ROUTE, { workOrderId: initialOrderId });
  }, [initialOrderId, navigation]);

  // Back from a work order: read the cache again, so its saves show in the list
  const wasFocused = useRef(isFocused);
  useEffect(() => {
    if (isFocused && !wasFocused.current) setReloadVersion((version) => version + 1);
    wasFocused.current = isFocused;
  }, [isFocused]);

  useEffect(() => {
    // The chief's review queue refreshes while the list is on screen (paused under a work order)
    if (accessRole !== "chiefMechanic" || !syncService || !isFocused) return;
    const unsubscribe = syncService.subscribe(() => setReloadVersion((version) => version + 1));
    const timer = setInterval(() => {
      void syncService.sync().catch((error) =>
        console.warn("[WorkOrderScreen] Review queue refresh failed", error));
    }, 30000);
    return () => { unsubscribe(); clearInterval(timer); };
  }, [accessRole, syncService, isFocused]);

  const chiefSupervisedOrders = workOrders.filter((order) => order.chiefMechanicId === user.id);
  const chiefReviewOrders = chiefSupervisedOrders.filter((order) => isAwaitingChiefReview(order, user.id));
  const activeChiefQueueMode =
    chiefQueueMode ??
    (initialDashboardFilter
      ? initialDashboardFilter.status === "Awaiting Review" ? "review" : "monitoring"
      : chiefReviewOrders.length > 0 ? "review" : "monitoring");
  const visibleOrders = accessRole === "mechanic"
    ? workOrders.filter((order) => order.assignedMechanicId === user.id)
    : accessRole === "chiefMechanic"
      ? activeChiefQueueMode === "review" ? chiefReviewOrders : chiefSupervisedOrders
      : [];
  const statusOptions = [
    ...new Set([
      ...visibleOrders.map((order) => order.status),
      ...dashboardWorkOrderStatuses,
    ]),
  ].sort();
  const typeOptions = [...new Set(visibleOrders.map((order) => order.maintenanceType))].sort();
  const priorityOptions = ["HIGH", "MEDIUM", "LOW"];
  const filtersActive = Boolean(searchQuery.trim() || statusFilter || mechanicFilterId || typeFilter || priorityFilter);
  const clearFilters = () => {
    setSearchQuery("");
    setStatusFilter(null);
    setMechanicFilterId(null);
    setMechanicFilterName(null);
    setTypeFilter(null);
    setPriorityFilter(null);
  };
  const filteredOrders = sortWorkOrdersForQueue(
    visibleOrders.filter((order) => {
      const query = searchQuery.trim().toLowerCase();
      const matchesQuery =
        order.number.toLowerCase().includes(query) ||
        order.plate.toLowerCase().includes(query) ||
        order.maintenanceType.toLowerCase().includes(query) ||
        order.mechanic.toLowerCase().includes(query) ||
        order.chiefMechanic.toLowerCase().includes(query);

      return matchesQuery && matchesWorkOrderDashboardFilter(order, statusFilter, mechanicFilterId) &&
        (!typeFilter || order.maintenanceType === typeFilter) &&
        (!priorityFilter || order.priority === priorityFilter);
    }),
  );

  const ordersPerPage = 10;
  const totalPages = Math.max(1, Math.ceil(filteredOrders.length / ordersPerPage));
  const pageOrders = filteredOrders.slice((currentPage - 1) * ordersPerPage, currentPage * ordersPerPage);
  const checklistProgress = (order: WorkOrder) => {
    const total = order.executionItems.length;
    const completed = order.executionItems.filter((item) => item.status === "checked" || item.status === "changed").length;
    return { completed, total, percent: total ? Math.round((completed / total) * 100) : 0 };
  };
  useEffect(() => {
    // Reset pagination when filters change so results start on the first page.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCurrentPage(1);
  }, [searchQuery, statusFilter, mechanicFilterId, typeFilter, priorityFilter, accessRole, user.id]);

  useEffect(() => {
    // Clamp the page when filtering reduces the available page count.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (currentPage > totalPages) setCurrentPage(totalPages);
  }, [currentPage, totalPages]);

  const openOrder = (orderId: string) => navigation.navigate(WORK_ORDER_ROUTE, { workOrderId: orderId });
  const openSearchedOrder = async (orderId: string) => {
    const historySaved = await searchHistory.recordSearch(searchQuery);
    if (!historySaved) {
      Alert.alert(
        "Search history unavailable",
        "The work order will open, but this search could not be saved.",
      );
    }
    openOrder(orderId);
  };
  const isChiefMechanicRole = accessRole === "chiefMechanic";

  const statusStyle = (status: WorkOrderStatus) => {
    switch (status) {
      case "Completed":
      case "Cancelled":
        return styles.statusCompleted;
      case "In Progress":
        return styles.statusInProgress;
      case "Due":
        return styles.statusDue;
      case "For Verification":
      case "Done":
        return styles.statusVerification;
      case "Rejected":
        return styles.statusRejected;
      case "For Repair":
        return styles.statusRepair;
      case "Overdue":
        return styles.statusOverdue;
      default:
        return styles.statusPending;
    }
  };

  const statusTextColor = (status: WorkOrderStatus) => {
    switch (status) {
      case "Due":
        return workOrderStatusTextColors.due;
      case "In Progress":
        return workOrderStatusTextColors.inProgress;
      case "For Verification":
      case "Done":
        return workOrderStatusTextColors.verification;
      case "Rejected":
        return workOrderStatusTextColors.rejected;
      case "For Repair":
        return workOrderStatusTextColors.repair;
      case "Overdue":
        return workOrderStatusTextColors.overdue;
      case "Completed":
      case "Cancelled":
        return workOrderStatusTextColors.completed;
      default:
        return workOrderStatusTextColors.pending;
    }
  };

  const renderStatusBadge = (status: WorkOrderStatus) => (
    <View style={[styles.statusBadge, statusStyle(status)]}>
      <Text style={[styles.statusBadgeText, { color: statusTextColor(status) }]}>{status}</Text>
    </View>
  );

  const renderPriorityBadge = (priority: WorkOrder["priority"]) => {
    const label = priority.charAt(0) + priority.slice(1).toLowerCase();
    const badgeStyle = priority === "HIGH"
      ? styles.priorityHigh
      : priority === "LOW"
        ? styles.priorityLow
        : styles.priorityMedium;
    const textStyle = priority === "HIGH"
      ? styles.priorityHighText
      : priority === "LOW"
        ? styles.priorityLowText
        : styles.priorityMediumText;
    return (
      <View style={[styles.priorityBadge, badgeStyle]}>
        <Text style={[styles.priorityBadgeText, textStyle]}>{label}</Text>
      </View>
    );
  };

  return (
    <ScrollView
      style={styles.listPageScroll}
      contentContainerStyle={styles.listPageContent}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
      refreshControl={refreshControl}
    >
      {refreshFeedback}
      <View style={styles.pageHeader}>
        <MobilePageHeader
          title="Work Orders"
          subtitle={isChiefMechanicRole
            ? "Review mechanic submissions and monitor supervised work"
            : "Your assigned work orders grouped by mechanic"}
        />
      </View>
      {!isChiefMechanicRole ? <MaintenanceStatusLegend /> : null}

      {isChiefMechanicRole ? (
        <View style={styles.chiefQueueToggle}>
          <TouchableOpacity
            style={[styles.chiefQueueTab, activeChiefQueueMode === "review" && styles.chiefQueueTabActive]}
            onPress={() => { setChiefQueueMode("review"); setCurrentPage(1); }}
            accessibilityRole="tab"
            accessibilityState={{ selected: activeChiefQueueMode === "review" }}
            accessibilityLabel={`Needs review, ${chiefReviewOrders.length} submissions`}
          >
            <Text style={[styles.chiefQueueTabText, activeChiefQueueMode === "review" && styles.chiefQueueTabTextActive]}>
              Needs review ({chiefReviewOrders.length})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.chiefQueueTab, activeChiefQueueMode === "monitoring" && styles.chiefQueueTabActive]}
            onPress={() => { setChiefQueueMode("monitoring"); setCurrentPage(1); }}
            accessibilityRole="tab"
            accessibilityState={{ selected: activeChiefQueueMode === "monitoring" }}
            accessibilityLabel={`All supervised, ${chiefSupervisedOrders.length} work orders`}
          >
            <Text style={[styles.chiefQueueTabText, activeChiefQueueMode === "monitoring" && styles.chiefQueueTabTextActive]}>
              All supervised ({chiefSupervisedOrders.length})
            </Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <View style={styles.searchRow}>
        <View style={styles.searchInputWrap}>
          <TextInput
            style={styles.searchInput}
            value={searchQuery}
            onChangeText={setSearchQuery}
            onSubmitEditing={() => void searchHistory.recordSearch(searchQuery)}
            accessibilityLabel="Search work orders by number, plate, task, or mechanic"
            autoCapitalize="none"
            placeholder="Search vehicle, task, or mechanic…"
            placeholderTextColor="#94a3b8"
            returnKeyType="search"
          />
          {searchQuery ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Clear work order search text"
              onPress={() => setSearchQuery("")}
              style={styles.searchClearButton}
            >
              <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
                <Path
                  d="m6 6 12 12M18 6 6 18"
                  stroke="#64748b"
                  strokeWidth={2}
                  strokeLinecap="round"
                />
              </Svg>
            </TouchableOpacity>
          ) : null}
        </View>
        <TouchableOpacity style={styles.filterButton} onPress={() => setShowFilters((value) => !value)}
          accessibilityRole="button" accessibilityLabel="Toggle work order filters" accessibilityState={{ expanded: showFilters }}>
          <Svg width={26} height={26} viewBox="0 0 24 24" fill="none" accessibilityLabel="Filter">
            <Path
              d="M3 4h18l-7 8.2v6.2l-4 2V12.2L3 4Z"
              stroke="#D4A93F"
              strokeWidth={2.3}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
          {statusFilter || mechanicFilterId || typeFilter || priorityFilter ? <View style={styles.activeFilterDot} /> : null}
        </TouchableOpacity>
      </View>

      {searchHistory.error ? (
        <Text accessibilityRole="alert" style={styles.searchHistoryError}>
          {searchHistory.error}
        </Text>
      ) : null}
      {!searchQuery.trim() ? (
        <View style={styles.searchHistorySection}>
          <View style={styles.searchHistoryHeader}>
            {isChiefMechanicRole ? (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={recentSearchesExpanded ? "Hide recent searches" : "Show recent searches"}
                accessibilityState={{ expanded: recentSearchesExpanded }}
                onPress={() => setRecentSearchesExpanded((expanded) => !expanded)}
                style={styles.searchHistoryExpandButton}
              >
                <Text style={styles.searchHistoryHeading}>Recent searches</Text>
                <Text style={styles.searchHistoryExpandText}>
                  {recentSearchesExpanded ? "Hide" : "Show"}
                </Text>
              </TouchableOpacity>
            ) : (
              <Text style={styles.searchHistoryHeading}>Recent searches</Text>
            )}
            {(!isChiefMechanicRole || recentSearchesExpanded) && searchHistory.items.length > 0 ? (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Clear work order search history"
                onPress={() => void searchHistory.clearHistory()}
                style={styles.searchHistoryClear}
              >
                <Text style={styles.searchHistoryClearText}>Clear</Text>
              </TouchableOpacity>
            ) : null}
          </View>
          {(!isChiefMechanicRole || recentSearchesExpanded) ? (
            searchHistory.loading ? (
              <Text style={styles.searchHistoryStatus}>Loading recent searches…</Text>
            ) : searchHistory.error ? null : searchHistory.items.length > 0 ? (
              searchHistory.items.map((query, index) => (
                <TouchableOpacity
                  key={`${query}-${index}`}
                  accessibilityRole="button"
                  accessibilityLabel={`Search work orders for ${query}`}
                  onPress={() => setSearchQuery(query)}
                  style={styles.searchHistoryItem}
                >
                  <Text numberOfLines={1} style={styles.searchHistoryText}>
                    {query}
                  </Text>
                </TouchableOpacity>
              ))
            ) : (
              <Text style={styles.searchHistoryStatus}>No recent searches yet.</Text>
            )
          ) : null}
        </View>
      ) : null}

      {showFilters && (
        <View style={styles.filterPanel}>
          {[
            { key: "status" as const, label: "Status", options: statusOptions, selected: statusFilter, select: setStatusFilter },
            { key: "type" as const, label: "Maintenance Type", options: typeOptions, selected: typeFilter, select: setTypeFilter },
            { key: "priority" as const, label: "Priority", options: priorityOptions, selected: priorityFilter, select: setPriorityFilter },
          ].map((filter) => (
            <View key={filter.key} style={styles.filterMenuSection}>
              <View style={styles.filterMenuHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.remarksLabel}>{filter.label}</Text>
                  <Text style={styles.filterSelectedValue}>{filter.key === "priority" && filter.selected ? filter.selected.charAt(0) + filter.selected.slice(1).toLowerCase() : filter.selected ?? "All"}</Text>
                </View>
                <TouchableOpacity
                  onPress={() => setOpenFilterMenu((current) => current === filter.key ? null : filter.key)}
                  accessibilityRole="button"
                  accessibilityLabel={`Choose ${filter.label.toLowerCase()}`}
                  accessibilityState={{ expanded: openFilterMenu === filter.key }}
                  style={styles.filterMenuButton}
                >
                  <Text style={styles.filterMenuButtonText}>•••</Text>
                </TouchableOpacity>
              </View>
              {openFilterMenu === filter.key && (
                <View style={styles.filterOptionsMenu}>
                  {[null, ...filter.options].map((option) => (
                    <TouchableOpacity
                      key={option ?? "all"}
                      onPress={() => { filter.select(option); setOpenFilterMenu(null); }}
                      accessibilityRole="button"
                      accessibilityState={{ selected: filter.selected === option }}
                      style={styles.filterOption}
                    >
                      <Text style={[styles.filterOptionText, filter.selected === option && styles.filterOptionTextSelected]}>
                        {filter.key === "priority" && option ? option.charAt(0) + option.slice(1).toLowerCase() : option ?? "All"}
                      </Text>
                      {filter.selected === option ? <Text style={styles.filterOptionCheck}>✓</Text> : null}
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </View>
          ))}
        </View>
      )}
      {mechanicFilterName ? (
        <Text style={styles.sectionText}>Mechanic: {mechanicFilterName}</Text>
      ) : null}
      <View style={styles.searchRow}>
        <Text style={styles.sectionText}>
          {isChiefMechanicRole && activeChiefQueueMode === "review"
            ? `${filteredOrders.length} submissions to review`
            : isChiefMechanicRole
              ? `${filteredOrders.length} of ${visibleOrders.length} supervised work orders`
              : `${filteredOrders.length} of ${visibleOrders.length} work orders`}
        </Text>
        {filtersActive && <TouchableOpacity onPress={clearFilters} accessibilityRole="button"><Text style={{ color: "#1a1f6e", fontWeight: "700" }}>Clear filters</Text></TouchableOpacity>}
      </View>

      <View style={styles.listContent}>
        {isLoading ? (
          <View style={styles.emptyStateCard}>
            <Text style={styles.emptyStateTitle}>Loading work orders…</Text>
          </View>
        ) : filteredOrders.length === 0 ? (
          <View style={styles.emptyStateCard}>
            <Text style={styles.emptyStateTitle}>
              {filtersActive
                ? "No matching work orders"
                : isChiefMechanicRole
                  ? activeChiefQueueMode === "review"
                    ? "You're all caught up"
                    : "No supervised work orders yet"
                  : "No assigned work orders"}
            </Text>
            <Text style={styles.emptyStateText}>
              {filtersActive
                ? "Try a different search or clear the filters."
                : accessRole === "mechanic"
                  ? "No execution work orders are assigned to you right now."
                  : activeChiefQueueMode === "review"
                    ? "New mechanic submissions that need your review will appear here."
                    : "Work orders assigned to you for supervision will appear here."}
            </Text>
          </View>
        ) : (
          pageOrders.map((order) => {
            const progress = checklistProgress(order);
            const needsChiefReview =
              isChiefMechanicRole && activeChiefQueueMode === "review";

            return (
                <Pressable
                  key={order.id}
                  style={[styles.orderCard, isChiefMechanicRole && styles.chiefOrderCard]}
                  onPress={() => void openSearchedOrder(order.id)}
                  accessibilityRole="button"
                  accessibilityLabel={`${needsChiefReview ? "Review" : "Open"} work order ${order.number} for ${order.plate}`}
                >
                  <View style={styles.orderCardHeader}>
                    <Text style={styles.orderNumber}>{order.number}</Text>
                    {needsChiefReview ? (
                      <View style={styles.chiefReviewBadge}>
                        <Text style={styles.chiefReviewBadgeText}>Needs review</Text>
                      </View>
                    ) : renderStatusBadge(order.status)}
                  </View>
                  {isChiefMechanicRole ? (
                    <View style={styles.chiefCardBody}>
                      <View style={styles.chiefVehicleRow}>
                        <Text style={styles.chiefPlate} numberOfLines={1}>{order.plate}</Text>
                        {renderPriorityBadge(order.priority)}
                      </View>
                      <Text style={styles.chiefMetadata} numberOfLines={2}>
                        {order.maintenanceType} · {order.mechanic}
                      </Text>
                      <View style={styles.chiefChecklist}>
                        <View style={styles.chiefChecklistHeader}>
                          <Text style={styles.chiefChecklistLabel}>Mechanic checklist</Text>
                          {progress.total > 0 ? (
                            <Text style={styles.progressPercent}>
                              {progress.percent}% · {progress.completed}/{progress.total}
                            </Text>
                          ) : null}
                        </View>
                        {progress.total > 0 ? (
                          <View style={styles.progressTrack}>
                            <View style={[styles.progressFill, { width: `${progress.percent}%` }]} />
                          </View>
                        ) : (
                          <Text style={styles.chiefChecklistUnavailable}>
                            No checklist items configured
                          </Text>
                        )}
                      </View>
                      <View style={styles.chiefOrderFooter}>
                        <Text style={styles.chiefDateCreated}>Created {order.dateCreated}</Text>
                        <View style={styles.chiefCardAction}>
                          <Text style={styles.chiefCardActionText}>
                            {needsChiefReview ? "Review submission" : "View progress"}
                          </Text>
                          <Text style={styles.cardArrow}>›</Text>
                        </View>
                      </View>
                    </View>
                  ) : (
                    <>
                      <View style={styles.cardBody}>
                        <Text style={styles.cardValue} numberOfLines={1}>
                          <Text style={styles.cardBoldLabel}>{order.plate}</Text>
                        </Text>
                        <View style={styles.cardRow}>
                          <Text style={styles.cardLabel}>Maintenance Type</Text>
                        </View>
                        <Text style={styles.cardValue}>
                          {order.maintenanceType}
                        </Text>
                        <View style={styles.cardRow}>
                          <Text style={styles.cardLabel}>Priority</Text>
                        </View>
                        {renderPriorityBadge(order.priority)}
                        <View style={styles.cardRow}>
                          <Text style={styles.cardLabel}>Mechanic</Text>
                        </View>
                        <Text style={styles.cardValue}>{order.mechanic}</Text>
                        <View style={styles.cardRow}>
                          <Text style={styles.cardLabel}>Date Created</Text>
                        </View>
                        <Text style={styles.cardValue}>{order.dateCreated}</Text>
                      </View>
                      <View style={styles.orderCardFooter}>
                        <Text style={styles.cardHint}>Open details</Text>
                        <Text style={styles.cardArrow}>›</Text>
                      </View>
                    </>
                  )}
                </Pressable>
            );
          })
        )}
        {!isLoading && filteredOrders.length > 0 && totalPages > 1 ? (
          <View style={styles.pagination}>
            <TouchableOpacity
              style={[styles.pageButton, currentPage === 1 && styles.pageButtonDisabled]}
              disabled={currentPage === 1}
              onPress={() => setCurrentPage((page) => Math.max(1, page - 1))}
              accessibilityRole="button"
              accessibilityLabel="Previous page"
            >
              <Text style={styles.pageButtonText}>Previous</Text>
            </TouchableOpacity>
            <Text style={styles.pageIndicator}>Page {currentPage} of {totalPages}</Text>
            <TouchableOpacity
              style={[styles.pageButton, currentPage === totalPages && styles.pageButtonDisabled]}
              disabled={currentPage === totalPages}
              onPress={() => setCurrentPage((page) => Math.min(totalPages, page + 1))}
              accessibilityRole="button"
              accessibilityLabel="Next page"
            >
              <Text style={styles.pageButtonText}>Next</Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  chiefQueueToggle: { flexDirection: "row", backgroundColor: "#e2e8f0", borderRadius: 12, padding: 4, gap: 4, marginBottom: 12 },
  chiefQueueTab: { flex: 1, minHeight: 44, paddingHorizontal: 8, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  chiefQueueTabActive: { backgroundColor: "#ffffff", shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 4, shadowOffset: { width: 0, height: 1 } },
  chiefQueueTabText: { color: "#475569", fontSize: 11, fontWeight: "700", textAlign: "center" },
  chiefQueueTabTextActive: { color: "#1a1f6e" },
  chiefOrderCard: { padding: 12, gap: 8 },
  chiefCardBody: { gap: 8 },
  chiefVehicleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  chiefPlate: { flex: 1, minWidth: 0, color: "#0d0d0d", fontSize: 16, fontWeight: "800" },
  chiefMetadata: { color: "#475569", fontSize: 13, fontWeight: "600" },
  chiefChecklist: { gap: 6 },
  chiefChecklistHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  chiefChecklistLabel: { color: "#64748b", fontSize: 11, fontWeight: "700" },
  chiefChecklistUnavailable: { color: "#64748b", fontSize: 11 },
  chiefOrderFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
    paddingTop: 8,
    marginTop: 2,
  },
  chiefDateCreated: { flex: 1, color: "#64748b", fontSize: 11 },
  chiefCardAction: { flexDirection: "row", alignItems: "center", gap: 2 },
  chiefCardActionText: { color: "#1a1f6e", fontSize: 12, fontWeight: "700" },
  progressPercent: { color: "#1a1f6e", fontSize: 12, fontWeight: "800" },
  progressTrack: { height: 7, marginTop: 7, borderRadius: 99, overflow: "hidden", backgroundColor: "#e2e8f0" },
  progressFill: { height: "100%", borderRadius: 99, backgroundColor: "#1a1f6e" },
  filterPanel: { padding: 12, backgroundColor: "#ffffff", borderRadius: 12, marginBottom: 12 },
  filterMenuSection: { marginBottom: 8 },
  filterMenuHeader: { flexDirection: "row", alignItems: "center", gap: 12 },
  filterSelectedValue: { color: "#1a1f6e", fontSize: 14, fontWeight: "600", marginTop: 3 },
  filterMenuButton: { minWidth: 44, minHeight: 44, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: "#f1f5f9" },
  filterMenuButtonText: { color: "#1a1f6e", fontSize: 18, fontWeight: "800", letterSpacing: 1 },
  filterOptionsMenu: { marginTop: 6, borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 10, overflow: "hidden" },
  filterOption: { minHeight: 44, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: "#ffffff", borderBottomWidth: 1, borderBottomColor: "#f1f5f9" },
  filterOptionText: { color: "#334155", fontSize: 14 },
  filterOptionTextSelected: { color: "#1a1f6e", fontWeight: "700" },
  filterOptionCheck: { color: "#1a1f6e", fontWeight: "800", fontSize: 16 },
  container: { flex: 1, backgroundColor: "#f1f5f9", padding: 16 },
  listPageScroll: { flex: 1, backgroundColor: "#f1f5f9" },
  listPageContent: { flexGrow: 1, padding: 16, paddingBottom: 24 },
  detailScroll: { flex: 1, minHeight: 0 },
  pageHeader: {
    marginBottom: 12,
  },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 12,
  },
  searchInputWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 12,
    backgroundColor: "#ffffff",
    paddingLeft: 14,
  },
  prioritySortHint: { color: "#64748b", fontSize: 12, marginTop: -8, marginBottom: 8 },
  searchInput: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 0,
    paddingVertical: 12,
    color: "#0d0d0d",
    fontSize: 14,
  },
  searchClearButton: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  searchHistorySection: {
    marginTop: -4,
    marginBottom: 12,
  },
  searchHistoryHeader: {
    minHeight: 40,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  searchHistoryExpandButton: {
    flex: 1,
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  searchHistoryHeading: {
    color: "#334155",
    fontSize: 13,
    fontWeight: "700",
  },
  searchHistoryExpandText: { color: "#1a1f6e", fontSize: 12, fontWeight: "700" },
  searchHistoryClear: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  searchHistoryClearText: {
    color: "#1a1f6e",
    fontSize: 13,
    fontWeight: "700",
  },
  searchHistoryItem: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
  },
  searchHistoryText: {
    color: "#334155",
    fontSize: 14,
  },
  searchHistoryStatus: {
    color: "#64748b",
    fontSize: 13,
    paddingVertical: 8,
  },
  searchHistoryError: {
    color: "#a32121",
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 8,
  },
  filterButton: {
    width: 44,
    height: 44,
    borderRadius: 12,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#1a1f6e",
  },
  filterButtonText: { color: "#ffffff", fontSize: 20, fontWeight: "700" },
  listContent: { paddingBottom: 20, gap: 12 },
  pagination: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 8 },
  pageButton: { minHeight: 44, paddingHorizontal: 16, borderRadius: 10, backgroundColor: "#1a1f6e", alignItems: "center", justifyContent: "center" },
  pageButtonDisabled: { backgroundColor: "#94a3b8" },
  pageButtonText: { color: "#ffffff", fontWeight: "700" },
  pageIndicator: { color: "#475569", fontWeight: "600" },
  groupSection: { gap: 10 },
  groupHeader: {
    backgroundColor: "#ffffff",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 6,
    shadowColor: "#000",
    shadowOpacity: 0.02,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
  groupLabel: {
    fontSize: 10,
    fontWeight: "700",
    color: "#94a3b8",
    textTransform: "uppercase",
    letterSpacing: 0.8,
  },
  groupMechanicName: {
    fontSize: 16,
    fontWeight: "800",
    color: "#1a1f6e",
  },
  groupCount: {
    fontSize: 12,
    fontWeight: "500",
    color: "#64748b",
  },
  orderCard: {
    backgroundColor: "#ffffff",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    padding: 14,
    gap: 10,
    shadowColor: "#000",
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  orderCardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  verificationMessage: {
    color: "#92400e",
    fontSize: 12,
    fontWeight: "700",
    marginTop: 8,
  },
  orderNumber: { fontSize: 16, fontWeight: "800", color: "#1a1f6e" },
  statusBadge: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1.5,
  },
  statusPending: workOrderStatusColors.pending,
  statusDue: workOrderStatusColors.due,
  statusInProgress: workOrderStatusColors.inProgress,
  statusVerification: workOrderStatusColors.verification,
  statusRejected: workOrderStatusColors.rejected,
  statusRepair: workOrderStatusColors.repair,
  statusOverdue: workOrderStatusColors.overdue,
  statusCompleted: workOrderStatusColors.completed,
  statusBadgeText: { fontSize: 11, fontWeight: "700" },
  chiefReviewBadge: { backgroundColor: "#fef3c7", borderColor: "#fcd34d", borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  chiefReviewBadgeText: { color: "#92400e", fontSize: 11, fontWeight: "700" },
  priorityBadge: { alignSelf: "flex-start", borderRadius: 999, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 4 },
  priorityHigh: { backgroundColor: "#fee2e2", borderColor: "#fca5a5" },
  priorityMedium: { backgroundColor: "#fef3c7", borderColor: "#fcd34d" },
  priorityLow: { backgroundColor: "#d1fae5", borderColor: "#6ee7b7" },
  priorityBadgeText: { fontSize: 11, fontWeight: "800" },
  priorityHighText: { color: "#9f1239" },
  priorityMediumText: { color: "#92400e" },
  priorityLowText: { color: "#065f46" },
  cardBody: { gap: 4 },
  cardRow: { marginTop: 8 },
  cardBoldLabel: {
    fontSize: 16,
    fontWeight: "700",
    color: "#0d0d0d",
  },
  cardLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: "#64748b",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  cardValue: {
    fontSize: 14,
    fontWeight: "600",
    color: "#0d0d0d",
  },
  orderCardFooter: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
    paddingTop: 8,
    marginTop: 4,
  },
  emptyStateCard: {
    backgroundColor: "#ffffff",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    padding: 20,
    alignItems: "center",
  },
  emptyStateTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#0d0d0d",
    marginBottom: 6,
  },
  emptyStateText: {
    color: "#64748b",
    fontSize: 13,
    textAlign: "center",
  },
  cardHint: { color: "#64748b", fontSize: 12 },
  cardArrow: { color: "#1a1f6e", fontSize: 22, fontWeight: "700" },

  /* Detail View Styles */
  detailHeaderBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
    paddingVertical: 4,
  },
  backButton: { minHeight: 44, justifyContent: "center" },
  backButtonText: { color: "#1a1f6e", fontWeight: "700", fontSize: 13 },
  exportButton: {
    minHeight: 44,
    paddingHorizontal: 8,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#1a1f6e",
    borderRadius: 8,
  },
  exportButtonContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  exportButtonText: { color: "#ffffff", fontWeight: "700", fontSize: 11 },

  templateBanner: {
    backgroundColor: "#f5f3ff",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#ddd6fe",
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 8,
  },
  templateBannerText: {
    color: "#4c1d95",
    fontWeight: "700",
    fontSize: 12,
  },

  stepBar: {
    flexDirection: "row",
    backgroundColor: "#ffffff",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    padding: 2,
    gap: 4,
    marginBottom: 8,
  },
  stepButton: {
    flex: 1,
    minHeight: 44,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: 8,
    paddingHorizontal: 4,
  },
  stepButtonActive: { backgroundColor: "#1a1f6e" },
  stepButtonText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#64748b",
    textAlign: "center",
  },
  stepButtonTextActive: { color: "#ffffff" },
  detailContent: { paddingBottom: 16, gap: 12 },
  detailCard: {
    backgroundColor: "#ffffff",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    padding: 18,
    gap: 14,
    shadowColor: "#000",
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  detailStatusRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  sectionTitle: { fontSize: 18, fontWeight: "800", color: "#0d0d0d" },
  sectionText: { color: "#64748b", fontSize: 13, marginTop: 2 },
  extensionSection: {
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
    paddingTop: 14,
    marginTop: 4,
    gap: 12,
  },
  extensionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  extensionHeading: { flex: 1, gap: 2 },
  extensionToggle: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: "#eff6ff",
  },
  extensionToggleText: { color: "#1d4ed8", fontSize: 12, fontWeight: "700" },
  extensionContent: { gap: 10 },
  extensionForm: { gap: 8 },
  extensionReasonInput: {
    minHeight: 84,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 10,
    backgroundColor: "#ffffff",
    color: "#0d0d0d",
    fontSize: 13,
    textAlignVertical: "top",
  },
  extensionCurrentDate: { color: "#334155", fontSize: 13, fontWeight: "700" },
  extensionHint: { color: "#475569", fontSize: 12, lineHeight: 18 },
  extensionFieldError: { color: "#991b1b", fontSize: 12 },
  extensionErrorBlock: { gap: 6 },
  extensionError: { color: "#991b1b", fontSize: 13 },
  extensionSuccess: { color: "#065f46", fontSize: 13, fontWeight: "700" },
  extensionRetry: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center" },
  extensionRetryText: { color: "#1d4ed8", fontWeight: "700" },
  extensionSubmit: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    backgroundColor: "#1a1f6e",
    paddingHorizontal: 12,
  },
  extensionSubmitDisabled: { opacity: 0.55 },
  extensionSubmitText: { color: "#ffffff", fontWeight: "700" },
  extensionHistory: { gap: 8, marginTop: 4 },
  extensionHistoryItem: {
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
    paddingTop: 10,
    gap: 4,
  },
  extensionHistoryHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  extensionHistoryStatus: { color: "#334155", fontSize: 12, fontWeight: "800" },
  extensionHistoryDate: { color: "#0f172a", fontSize: 12, fontWeight: "700" },
  extensionHistoryBody: { color: "#475569", fontSize: 12, lineHeight: 17 },

  /* Schedule Details */
  scheduleGrid: {
    display: "flex",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 16,
  },
  scheduleItem: {
    flex: 1,
    minWidth: "48%",
    paddingBottom: 12,
  },
  scheduleLabel: {
    fontSize: 10,
    fontWeight: "700",
    color: "#94a3b8",
    textTransform: "uppercase",
    marginBottom: 6,
    letterSpacing: 0.6,
  },
  scheduleValue: {
    fontSize: 15,
    fontWeight: "600",
    color: "#0d0d0d",
  },

  /* Execution Checklist */
  checklistItemCard: {
    backgroundColor: "#f8fafc",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    padding: 14,
    gap: 11,
    marginBottom: 12,
  },
  checklistItemLabel: {
    fontSize: 15,
    fontWeight: "700",
    color: "#0d0d0d",
  },
  checklistItemStatus: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    backgroundColor: "#f1f5f9",
    borderRadius: 8,
  },
  statusLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: "#64748b",
  },
  pillButtonRow: {
    flexDirection: "row",
    gap: 8,
    flexWrap: "wrap",
  },
  pillButton: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#f8fafc",
    justifyContent: "center",
    alignItems: "center",
  },
  pillButtonText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#64748b",
  },
  pillButtonTextActive: { color: "#ffffff" },

  chiefMechanicSection: {
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
    paddingTop: 12,
    marginTop: 8,
    gap: 8,
  },
  dropdownSection: {
    gap: 8,
    paddingTop: 4,
  },
  dropdownLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: "#64748b",
    textTransform: "uppercase",
  },
  dropdownButton: {
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: "#ffffff",
  },
  dropdownButtonText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#0d0d0d",
  },
  dropdownMenu: {
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 10,
    backgroundColor: "#ffffff",
    overflow: "hidden",
  },
  dropdownOption: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
  },
  dropdownOptionText: {
    fontSize: 13,
    color: "#0d0d0d",
  },

  /* Parts & Photos */
  partsSection: {
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
    paddingTop: 16,
    marginTop: 16,
    gap: 12,
  },
  emptyPartsText: {
    fontSize: 13,
    color: "#94a3b8",
    fontStyle: "italic",
  },
  partsItemCard: {
    backgroundColor: "#f8fafc",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    padding: 14,
    gap: 12,
    marginBottom: 12,
  },
  partsItemTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: "#0d0d0d",
  },
  partsItemRow: {
    flexDirection: "row",
    gap: 12,
  },
  partsItemColumn: {
    flex: 1,
  },
  partsLabel: {
    fontSize: 10,
    fontWeight: "700",
    color: "#94a3b8",
    textTransform: "uppercase",
    marginBottom: 6,
    letterSpacing: 0.6,
  },
  partsValue: {
    fontSize: 14,
    fontWeight: "600",
    color: "#0d0d0d",
  },
  attachmentLink: {
    color: "#1a1f6e",
    textDecorationLine: "underline",
  },
  activeFilterDot: {
    position: "absolute",
    width: 8,
    height: 8,
    borderRadius: 4,
    top: 7,
    right: 7,
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#1a1f6e",
  },
  attachmentDelete: {
    color: "#b91c1c",
    fontSize: 13,
    fontWeight: "700",
  },
  legacyAttachmentText: {
    color: "#92400e",
    fontSize: 13,
    fontWeight: "600",
  },
  attachmentActionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  attachmentPreviewBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.94)",
    justifyContent: "center",
    alignItems: "center",
    padding: 28,
  },
  attachmentPreviewImageFrame: {
    width: "88%",
    height: "76%",
  },
  attachmentPreviewImage: {
    width: "100%",
    height: "85%",
  },
  checklistRequiredBackdrop: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
    backgroundColor: "rgba(12, 17, 47, 0.66)",
  },
  checklistRequiredCard: {
    width: "100%",
    maxWidth: 420,
    maxHeight: "88%",
    padding: 22,
    borderRadius: 22,
    backgroundColor: "#ffffff",
    shadowColor: "#0c112f",
    shadowOpacity: 0.24,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    elevation: 18,
  },
  checklistRequiredHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    marginBottom: 14,
  },
  checklistRequiredIcon: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#fff6df",
  },
  checklistRequiredTitle: {
    flex: 1,
    color: "#1a1f6e",
    fontSize: 19,
    fontWeight: "800",
    lineHeight: 25,
  },
  checklistRequiredBody: {
    maxHeight: 360,
    flexGrow: 0,
    flexShrink: 1,
  },
  checklistRequiredBodyContent: {
    gap: 12,
    paddingBottom: 4,
  },
  checklistRequiredMessage: {
    color: "#334155",
    fontSize: 15,
    fontWeight: "600",
    lineHeight: 22,
  },
  checklistRequiredItem: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    paddingHorizontal: 2,
  },
  checklistRequiredBullet: {
    width: 7,
    height: 7,
    borderRadius: 4,
    marginTop: 7,
    backgroundColor: "#d4a93f",
  },
  checklistRequiredItemText: {
    flex: 1,
    color: "#475569",
    fontSize: 14,
    lineHeight: 20,
  },
  checklistRequiredGuidance: {
    marginTop: 4,
    padding: 12,
    borderRadius: 12,
    backgroundColor: "#f1f5f9",
  },
  checklistRequiredGuidanceText: {
    color: "#334155",
    fontSize: 13,
    lineHeight: 19,
  },
  checklistRequiredButton: {
    minHeight: 50,
    marginTop: 18,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#1a1f6e",
    shadowColor: "#1a1f6e",
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  checklistRequiredButtonText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "800",
  },
  pdfExportBackdrop: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
    backgroundColor: "rgba(12, 17, 47, 0.66)",
  },
  pdfExportCard: {
    width: "100%",
    maxWidth: 380,
    padding: 26,
    borderRadius: 22,
    alignItems: "center",
    backgroundColor: "#ffffff",
    shadowColor: "#0c112f",
    shadowOpacity: 0.24,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    elevation: 18,
  },
  pdfExportStatusIcon: {
    width: 58,
    height: 58,
    marginBottom: 18,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  pdfExportSuccessIcon: {
    backgroundColor: "#e8f7ed",
  },
  pdfExportErrorIcon: {
    backgroundColor: "#fff0ef",
  },
  pdfExportCancelledIcon: {
    backgroundColor: "#fff6df",
  },
  pdfExportInfoIcon: {
    backgroundColor: "#eef2ff",
  },
  pdfExportTitle: {
    color: "#1a1f6e",
    fontSize: 24,
    fontWeight: "800",
    lineHeight: 31,
    textAlign: "center",
  },
  pdfExportMessage: {
    marginTop: 8,
    color: "#334155",
    fontSize: 15,
    lineHeight: 22,
    textAlign: "center",
  },
  pdfExportButton: {
    width: "100%",
    minHeight: 50,
    marginTop: 22,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#1a1f6e",
    shadowColor: "#1a1f6e",
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  pdfExportButtonText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "800",
  },
  partsInput: {
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 10,
    backgroundColor: "#ffffff",
    color: "#0d0d0d",
    fontSize: 13,
  },
  partsSuggestions: {
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 8,
    backgroundColor: "#ffffff",
    overflow: "hidden",
  },
  partsSuggestion: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
  },
  partsSuggestionText: { color: "#1e293b", fontSize: 13 },
  partsSuggestionEmpty: { color: "#475569", fontSize: 12, padding: 10 },
  uploadButton: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 8,
    backgroundColor: "#f1f5f9",
    justifyContent: "center",
    alignItems: "center",
    marginTop: 4,
  },
  uploadButtonText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#64748b",
  },
  noFileText: {
    fontSize: 12,
    color: "#cbd5e1",
    fontStyle: "italic",
  },
  costSummaryRow: {
    flexDirection: "row",
    gap: 12,
    marginTop: 8,
  },
  costCard: {
    flex: 1,
    backgroundColor: "#f8fafc",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    paddingHorizontal: 12,
    paddingVertical: 14,
  },
  costLabel: {
    fontSize: 10,
    fontWeight: "700",
    color: "#64748b",
    textTransform: "uppercase",
    marginBottom: 4,
  },
  costValue: {
    fontSize: 18,
    fontWeight: "700",
    color: "#0d0d0d",
  },

  /* Inspection Checklist */
  inspectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
  },
  reviewBadge: {
    backgroundColor: "#fef3c7",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  reviewBadgeText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#b45309",
  },
  inspectionItemCard: {
    backgroundColor: "#f8fafc",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    padding: 12,
    gap: 10,
    marginBottom: 12,
  },
  inspectionItemLabel: {
    fontSize: 14,
    fontWeight: "700",
    color: "#0d0d0d",
  },
  inspectionPillRow: {
    flexDirection: "row",
    gap: 8,
  },
  inspectionPillButton: {
    flex: 1,
    minHeight: 44,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    backgroundColor: "#f8fafc",
    justifyContent: "center",
    alignItems: "center",
  },
  inspectionPillPass: {
    backgroundColor: "#dcfce7",
    borderColor: "#86efac",
  },
  inspectionPillFail: {
    backgroundColor: "#fee2e2",
    borderColor: "#fca5a5",
  },
  inspectionPillText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#64748b",
  },
  inspectionPillTextActive: { color: "#ffffff" },

  remarksSection: {
    gap: 8,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
  },
  remarksLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: "#64748b",
    textTransform: "uppercase",
  },
  remarksInput: {
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: "#ffffff",
    color: "#0d0d0d",
    fontSize: 13,
    textAlignVertical: "top",
  },
  inspectionStatusBanner: {
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: "#f8fafc",
    gap: 3,
  },
  inspectionStatusLabel: {
    fontSize: 10,
    fontWeight: "700",
    color: "#64748b",
    textTransform: "uppercase",
  },
  inspectionStatusValue: {
    fontSize: 15,
    fontWeight: "800",
    color: "#1a1f6e",
  },

  resultsRow: {
    flexDirection: "row",
    gap: 12,
    marginTop: 12,
  },
  resultsCard: {
    flex: 1,
    backgroundColor: "#f8fafc",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  resultsLabel: {
    fontSize: 10,
    fontWeight: "700",
    color: "#64748b",
    textTransform: "uppercase",
    marginBottom: 4,
  },
  resultsValue: {
    fontSize: 13,
    fontWeight: "700",
    color: "#0d0d0d",
  },

  noteInput: {
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 10,
    backgroundColor: "#ffffff",
    color: "#0d0d0d",
    fontSize: 13,
  },

  bottomBar: {
    flexDirection: "row",
    gap: 8,
    backgroundColor: "#ffffff",
    borderRadius: 14,
    padding: 8,
    marginTop: 8,
    flexShrink: 0,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    shadowColor: "#000",
    shadowOpacity: 0.08,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  startDateNotice: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    marginTop: 8,
    backgroundColor: "#fff7ed",
    borderWidth: 1,
    borderColor: "#fed7aa",
  },
  startDateNoticeText: { color: "#9a3412", fontSize: 12, fontWeight: "600" },
  bottomButtonSecondary: {
    flex: 1,
    minHeight: 44,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: 10,
    backgroundColor: "#f1f5f9",
  },
  bottomButtonSecondaryText: {
    color: "#0d0d0d",
    fontWeight: "700",
    fontSize: 13,
  },
  bottomButtonPrimary: {
    flex: 1,
    minHeight: 44,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: 10,
    backgroundColor: "#1a1f6e",
  },
  bottomButtonPrimaryText: {
    color: "#ffffff",
    fontWeight: "700",
    fontSize: 13,
    textAlign: "center",
  },
  inspectionActionButton: {
    flex: 1.35,
    paddingHorizontal: 8,
  },
  inspectionActionDisabled: {
    backgroundColor: "#94a3b8",
  },
  completedActionButton: {
    backgroundColor: "#e2e8f0",
    borderWidth: 1,
    borderColor: "#cbd5e1",
  },
  completedActionButtonText: {
    color: "#475569",
  },
  inspectionDecisionFooter: {
    flex: 1.25,
    minHeight: 44,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: 10,
    paddingHorizontal: 6,
    backgroundColor: "#1a1f6e",
  },
  inspectionDecisionFooterText: {
    color: "#ffffff",
    fontWeight: "800",
    fontSize: 12,
    textAlign: "center",
  },

  /* AI Features Styles */
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
  },
  aiInsightsHeaderButton: {
    backgroundColor: "#1a1f6e",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  aiInsightsHeaderButtonText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "700",
  },
  aiCardContainer: {
    backgroundColor: "#f0fdf4",
    borderColor: "#bbf7d0",
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
    gap: 10,
  },
  aiCardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  aiCardTitle: {
    fontSize: 15,
    fontWeight: "800",
    color: "#15803d",
  },
  aiRefreshButton: {
    backgroundColor: "#16a34a",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  aiRefreshButtonText: {
    color: "#ffffff",
    fontSize: 11,
    fontWeight: "700",
  },
  aiLoadingBlock: {
    paddingVertical: 14,
    alignItems: "center",
    gap: 8,
  },
  aiLoadingText: {
    fontSize: 12,
    color: "#166534",
    fontWeight: "600",
  },
  aiCardContent: {
    gap: 10,
  },
  aiAdvisoryText: {
    fontSize: 13,
    color: "#166534",
    lineHeight: 18,
    fontWeight: "500",
  },
  aiSectionsContainer: {
    gap: 8,
  },
  aiSectionCard: {
    backgroundColor: "#ffffff",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#bbf7d0",
    padding: 10,
    gap: 4,
  },
  aiSectionTitle: {
    fontSize: 12,
    fontWeight: "800",
    color: "#15803d",
    textTransform: "uppercase",
    marginBottom: 4,
  },
  aiBulletRow: {
    flexDirection: "row",
    gap: 6,
    alignItems: "flex-start",
  },
  aiBulletDot: {
    fontSize: 14,
    color: "#16a34a",
    fontWeight: "700",
  },
  aiBulletText: {
    fontSize: 12,
    color: "#334155",
    lineHeight: 16,
    flex: 1,
  },
  aiChecklistSection: {
    marginTop: 8,
    paddingTop: 10,
    borderTopWidth: 1,
    borderColor: "#dcfce7",
    gap: 8,
  },
  aiChecklistHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  aiChecklistTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: "#15803d",
    flex: 1,
  },
  aiStepItem: {
    flexDirection: "row",
    gap: 8,
    backgroundColor: "#ffffff",
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#dcfce7",
  },
  aiStepNumber: {
    fontSize: 13,
    fontWeight: "800",
    color: "#15803d",
  },
  aiStepTextContainer: {
    flex: 1,
    gap: 2,
  },
  aiStepTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: "#0f172a",
  },
  aiStepPriority: {
    fontSize: 11,
    fontWeight: "800",
    color: "#dc2626",
  },
  aiStepDesc: {
    fontSize: 12,
    color: "#475569",
    lineHeight: 16,
  },

  /* Screenshot-Matched Gemini AI UI Styles */
  aiWebCardContainer: {
    backgroundColor: "#ffffff",
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    marginBottom: 16,
    overflow: "hidden",
    shadowColor: "#000",
    shadowOpacity: 0.05,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  aiWebHeaderBar: {
    backgroundColor: "#f8fafc",
    borderBottomWidth: 1,
    borderColor: "#f1f5f9",
    padding: 16,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
    flexWrap: "wrap",
  },
  aiWebHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flex: 1,
    minWidth: 220,
  },
  aiWebSparkleBadge: {
    width: 40,
    height: 40,
    borderRadius: 14,
    backgroundColor: "#eff6ff",
    borderWidth: 1,
    borderColor: "#dbeafe",
    justifyContent: "center",
    alignItems: "center",
  },
  aiWebSparkleIcon: {
    fontSize: 18,
  },
  aiWebHeaderTextGroup: {
    flex: 1,
    gap: 2,
  },
  aiWebTitle: {
    fontSize: 15,
    fontWeight: "800",
    color: "#0f172a",
  },
  aiWebSubtitle: {
    fontSize: 12,
    color: "#64748b",
    lineHeight: 16,
  },
  aiWebReGenerateButton: {
    backgroundColor: "#1a1f6e",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 9,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    shadowColor: "#1a1f6e",
    shadowOpacity: 0.2,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  aiWebReGenerateText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "700",
  },
  aiWebLoadingBlock: {
    padding: 24,
    alignItems: "center",
    gap: 10,
  },
  aiWebLoadingText: {
    fontSize: 13,
    color: "#475569",
    textAlign: "center",
    lineHeight: 18,
    fontWeight: "500",
  },
  aiWebBody: {
    padding: 16,
    gap: 16,
  },
  aiWebSectionBlock: {
    gap: 10,
  },
  aiWebSectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 4,
  },
  aiWebSectionHeaderIcon: {
    fontSize: 14,
  },
  aiWebSectionHeaderTitle: {
    fontSize: 12,
    fontWeight: "800",
    color: "#2563eb",
    letterSpacing: 0.5,
  },
  aiWebStepList: {
    gap: 10,
  },
  aiWebStepCard: {
    backgroundColor: "#f8fafc",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    padding: 14,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 12,
  },
  aiWebStepLeft: {
    flexDirection: "row",
    gap: 12,
    flex: 1,
  },
  aiWebStepCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: "#dbeafe",
    justifyContent: "center",
    alignItems: "center",
    marginTop: 1,
  },
  aiWebStepCircleText: {
    fontSize: 12,
    fontWeight: "800",
    color: "#2563eb",
  },
  aiWebStepContent: {
    flex: 1,
    gap: 3,
  },
  aiWebStepTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: "#0f172a",
  },
  aiWebStepDesc: {
    fontSize: 12,
    color: "#475569",
    lineHeight: 17,
  },
  aiWebPriorityBadge: {
    backgroundColor: "#dbeafe",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    alignSelf: "flex-start",
  },
  aiWebPriorityText: {
    fontSize: 10,
    fontWeight: "800",
    color: "#1d4ed8",
    letterSpacing: 0.5,
  },
  aiWebGrid: {
    gap: 12,
  },
  aiWebGridCard: {
    backgroundColor: "#f0f9ff",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#e0f2fe",
    padding: 14,
    gap: 8,
  },
  aiWebGridCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  aiWebGridCardIcon: {
    fontSize: 14,
  },
  aiWebGridCardTitle: {
    fontSize: 12,
    fontWeight: "800",
    color: "#0284c7",
    letterSpacing: 0.5,
  },
  aiWebGridCardBody: {
    gap: 6,
  },
  aiWebBulletRow: {
    flexDirection: "row",
    gap: 6,
    alignItems: "flex-start",
  },
  aiWebBulletDot: {
    fontSize: 14,
    color: "#0284c7",
    fontWeight: "700",
  },
  aiWebBulletText: {
    fontSize: 12,
    color: "#334155",
    lineHeight: 17,
    flex: 1,
  },
  /* Manual Generate Prompt Styles */
  aiWebPromptContainer: {
    backgroundColor: "#ffffff",
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    padding: 24,
    marginBottom: 16,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    shadowColor: "#000",
    shadowOpacity: 0.05,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  aiWebPromptBadge: {
    width: 52,
    height: 52,
    borderRadius: 18,
    backgroundColor: "#eff6ff",
    borderWidth: 1,
    borderColor: "#dbeafe",
    justifyContent: "center",
    alignItems: "center",
  },
  aiWebPromptIcon: {
    fontSize: 24,
  },
  aiWebPromptTextGroup: {
    alignItems: "center",
    gap: 4,
    maxWidth: 320,
  },
  aiWebPromptTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: "#0f172a",
    textAlign: "center",
  },
  aiWebPromptSubtext: {
    fontSize: 12,
    color: "#64748b",
    textAlign: "center",
    lineHeight: 18,
  },
  aiWebGenerateButton: {
    backgroundColor: "#1a1f6e",
    borderRadius: 14,
    paddingHorizontal: 20,
    paddingVertical: 12,
    marginTop: 4,
    shadowColor: "#1a1f6e",
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
  },
  aiWebGenerateButtonText: {
    color: "#ffffff",
    fontSize: 13,
    fontWeight: "700",
  },
});

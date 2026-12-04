import { ArrowLeft, Bell, History, Search, X } from "lucide-react-native";
import { useEffect, useMemo, useState } from "react";
import { BackHandler, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { getMaintenanceSchedules, getVehicles } from "../database/database";
import type { AuthenticatedUser, MobileAccessRole } from "../services/AuthService";
import {
  buildNotificationSearchItems,
  buildWorkOrderSearchItems,
  chiefNamesByOrder,
  filterGlobalSearchItems,
  type WorkOrderSearchItem,
} from "../services/globalSearch";
import type { MaintenanceNotification } from "../services/NotificationService";
import { useSearchHistory } from "../services/useSearchHistory";

import { Card, Divider, EmptyState, ErrorLine, IconButton, IconWell, Row, SectionHead, SkeletonRows } from "../vrms/ui/primitives";
import { TOUCH, radius, ui } from "../vrms/ui/tokens";
import { loadWorkOrdersFromCache, type WorkOrder } from "./workOrderModel";
import { WorkOrderRow } from "./WorkOrderScreen";
import { notify } from "../components/notify";

// VRMS spec 0035 child 0002, AC-3: VMMS's search over its work orders and notifications, drawn
// like the Repairs search. It covers the tabs, opened from the Dashboard's and Maintenance's title
// rows. Recent searches show only here, while the field is empty.

type Props = {
  user: AuthenticatedUser;
  accessRole: MobileAccessRole;
  notifications: MaintenanceNotification[];
  notificationsError?: string | null;
  onOpenWorkOrder: (workOrderId: string) => void;
  onOpenNotification: (notification: MaintenanceNotification) => void;
  onClose: () => void;
};

type Loaded = { orders: Map<string, WorkOrder>; items: WorkOrderSearchItem[] };

export function SearchScreen({ user, accessRole, notifications, notificationsError, onOpenWorkOrder, onOpenNotification, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const history = useSearchHistory(user.id, "global");
  const [term, setTerm] = useState("");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const chief = accessRole === "chiefMechanic";

  useEffect(() => {
    let active = true;
    Promise.all([getMaintenanceSchedules(), getVehicles(), loadWorkOrdersFromCache()])
      .then(([schedules, vehicles, orders]) => {
        if (!active) return;
        setLoaded({
          orders: new Map(orders.map((order) => [order.id, order])),
          items: buildWorkOrderSearchItems(
            schedules,
            vehicles,
            user.id,
            chief ? "chiefMechanic" : "mechanic",
            chiefNamesByOrder(orders),
          ),
        });
        setFailed(false);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [attempt, chief, user.id]);

  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => back.remove();
  }, [onClose]);

  const query = term.trim();
  const { workOrders, notices } = useMemo(() => {
    const found = filterGlobalSearchItems([...(loaded?.items ?? []), ...buildNotificationSearchItems(notifications)], query);
    return {
      workOrders: found.flatMap((item) => (item.kind === "work-order" ? (loaded?.orders.get(item.workOrderId) ?? []) : [])),
      notices: found.flatMap((item) => (item.kind === "notification" ? item : [])),
    };
  }, [loaded, notifications, query]);

  const openResult = async (open: () => void) => {
    if (!(await history.recordSearch(term))) notify({ kind: "err", title: "This search wasn't saved to your recent searches" });
    onClose();
    open();
  };

  return (
    <View style={[styles.page, { paddingTop: insets.top }]}>
      <View style={styles.bar}>
        <IconButton icon={ArrowLeft} label="Close search" tone="plain" onPress={onClose} />
        <View style={styles.field}>
          <Search size={18} color={ui.muted} />
          <TextInput
            value={term}
            onChangeText={setTerm}
            onSubmitEditing={() => void history.recordSearch(term)}
            placeholder="Plate, work order, task or mechanic"
            placeholderTextColor={ui.muted}
            autoFocus
            autoCapitalize="none"
            returnKeyType="search"
            style={styles.input}
            accessibilityLabel="Search work orders and notifications"
          />
          {term ? (
            <Pressable onPress={() => setTerm("")} accessibilityRole="button" accessibilityLabel="Clear the search" hitSlop={15}>
              <X size={18} color={ui.muted} />
            </Pressable>
          ) : null}
        </View>
      </View>

      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24 }} keyboardShouldPersistTaps="handled">
        {failed ? <ErrorLine message="Couldn't load your work orders." onRetry={() => setAttempt((n) => n + 1)} /> : null}
        {query && notificationsError ? <Text style={styles.note}>Notifications may be missing: they didn&apos;t load.</Text> : null}

        {!query && history.items.length > 0 ? (
          <>
            <View style={styles.recentHead}>
              <SectionHead title="Recent searches" />
              <Pressable onPress={() => void history.clearHistory()} accessibilityRole="button" accessibilityLabel="Clear recent searches" style={styles.clear}>
                <Text style={styles.clearText}>Clear</Text>
              </Pressable>
            </View>
            <Card style={styles.inset}>
              {history.items.map((recent, index) => (
                <View key={recent}>
                  {index > 0 ? <Divider inset={50} /> : null}
                  <Row label={`Search again for ${recent}`} onPress={() => setTerm(recent)} style={styles.recent}>
                    <History size={18} color={ui.muted} />
                    <Text numberOfLines={1} style={styles.recentText}>{recent}</Text>
                  </Row>
                </View>
              ))}
            </Card>
          </>
        ) : null}

        {query && !loaded && !failed ? <SkeletonRows count={3} /> : null}
        {workOrders.length > 0 ? (
          <>
            <SectionHead title="Work orders" count={workOrders.length} />
            <Card style={styles.inset}>
              {workOrders.map((order, index) => (
                <View key={order.id}>
                  {index > 0 ? <Divider /> : null}
                  <WorkOrderRow order={order} chief={chief} onPress={() => void openResult(() => onOpenWorkOrder(order.id))} />
                </View>
              ))}
            </Card>
          </>
        ) : null}
        {notices.length > 0 ? (
          <>
            <SectionHead title="Notifications" count={notices.length} />
            <Card style={styles.inset}>
              {notices.map((item, index) => (
                <View key={item.id}>
                  {index > 0 ? <Divider /> : null}
                  <Row label={item.title} onPress={() => void openResult(() => onOpenNotification(item.notification))}>
                    <IconWell icon={Bell} />
                    <Text numberOfLines={2} style={styles.notice}>{item.title}</Text>
                  </Row>
                </View>
              ))}
            </Card>
          </>
        ) : null}
        {query && loaded && workOrders.length + notices.length === 0 ? (
          <EmptyState icon={Search} title="No matches" body="Try the plate or the work order number." />
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { ...StyleSheet.absoluteFill, backgroundColor: ui.page },
  bar: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 8 },
  field: { flex: 1, minHeight: TOUCH, borderRadius: radius.field, backgroundColor: ui.chip, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, marginRight: 8 },
  input: { flex: 1, fontSize: 15, color: ui.ink, paddingVertical: 8 },
  inset: { marginHorizontal: 16 },
  note: { fontSize: 13, color: ui.muted, paddingHorizontal: 20, paddingTop: 8 },
  recentHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  clear: { minHeight: TOUCH, justifyContent: "center", paddingHorizontal: 20 },
  clearText: { fontSize: 14, fontWeight: "600", color: ui.navy },
  recent: { minHeight: 52 },
  recentText: { flex: 1, fontSize: 15, color: ui.ink },
  notice: { flex: 1, fontSize: 14, color: ui.body },
});

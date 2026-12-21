import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import {
  Animated,
  AppState,
  ActivityIndicator,
  Dimensions,
  Easing,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { BottomSheetModalProvider } from "@gorhom/bottom-sheet";
import { NavigationContainer, StackActions, createNavigationContainerRef } from "@react-navigation/native";
import type { BottomTabBarProps } from "@react-navigation/bottom-tabs";

import { initializeDatabase } from "./database/database";
import { DashboardScreen } from "./screens/DashboardScreen";
import { DashboardWithRepairs } from "./screens/DashboardWithRepairs";
import type { DashboardWorkOrderFilter } from "./screens/workOrderDashboardFilter";
import { LoginScreen } from "./screens/LoginScreen";
import { ForgotPasswordScreen } from "./screens/ForgotPasswordScreen";
import { SearchScreen } from "./screens/SearchScreen";
import { ProfileScreen } from "./screens/ProfileScreen";
import { ChangePasswordScreen, DeleteAccountScreen, PersonalDetailsScreen } from "./screens/ProfileForms";
import { FuelApprovalsScreen } from "./screens/FuelApprovalsScreen";
import { NotificationsScreen } from "./screens/NotificationsScreen";
import { useFuelApprovals } from "./services/useFuelApprovals";
import { clearUserData, prepareForUser, unsentChanges } from "./services/userData";
import { applyDarkNavigationButtons, keepDarkNavigationButtons } from "./services/systemBars";
import NetInfo from "@react-native-community/netinfo";
import { setMonitoringUser } from "./services/monitoring";
import { dropPushToken, finishPushTokenDrop } from "./services/pushToken";
import { useNotifications } from "./services/useNotifications";
import { registerVmmsPushDevice, registerVmmsPushDeviceIfAllowed, unregisterVmmsPushDevice } from "./services/vmmsPushDevice";
import * as Notifications from "expo-notifications";
import { useWorkOrderPlates } from "./services/useWorkOrderPlates";
import { WorkOrderScreen } from "./screens/WorkOrderScreen";
import { WorkOrderDepsProvider } from "./screens/workOrderDeps";
import { canOpenFromNotification, notOpenableMessage } from "./screens/workOrderAccess";
import {
  API_BASE_URL,
  AuthService,
  type AuthenticatedUser,
} from "./services/AuthService";
import type { MaintenanceNotification } from "./services/NotificationService";
import { SyncService } from "./services/SyncService";
import { subscribeSessionEnded } from "./services/mobileAuthRefresh";
import { SignOutSheet } from "./components/SignOutSheet";
import type { SheetHandle } from "./vrms/ui/Sheet";
import { setVrmsAuthHandlers, vrmsApi } from "./vrms/api/client";
import {
  homeScreen,
  roleLine,
  visibleScreens,
  type ScreenKey,
} from "./vrms/logic/audiences";
import {
  readAudienceState,
  subscribeAudiences,
  type AudienceState,
} from "./services/mobileAudiences";
import { clearOutbox } from "./vrms/repositories/outbox";
import { useOutboxSync } from "./vrms/sync/useOutboxSync";
import {
  FULL_SCREEN_ROUTES,
  VrmsSessionProvider,
  WorkingOnBar,
  useVrmsInboxGrouped,
  useVrmsPreferences,
  useWorkingOn,
  vrmsEventName,
  vrmsNowTag,
} from "./vrms/screens";
import {
  configurePushPresentation,
  registerIfNewlyAllowed,
  registerPushDevice,
  unregisterPushDevice,
} from "./vrms/push/pushDevice";
import { usePushRouting } from "./vrms/push/usePushRouting";
import { RootTabs, ShellRenderProvider } from "./navigation/RootTabs";
import type { RootTabParams } from "./navigation/types";
import { ShellTabBar, TAB_LABELS } from "./navigation/ShellTabBar";
import { TabTitle } from "./navigation/TabTitle";
import { ticketInTab } from "./navigation/ticketInTab";
import { ShellToaster } from "./navigation/ShellToaster";
import { useNetOffline } from "./services/useNetOffline";
import { buildInboxRows, type VrmsInboxGroup } from "./services/inboxRows";
import { RepairNotificationsScreen } from "./screens/RepairNotificationsScreen";
import { VmmsNotificationSettingsScreen } from "./screens/VmmsNotificationSettingsScreen";
import { notify, dismissNotify } from "./components/notify";

// VRMS spec 0035, AC-21: pushes that arrive while the app is open still show
configurePushPresentation();

const authService = new AuthService(API_BASE_URL);
// VRMS spec 0035 child 0002, AC-2: push and inbox routing reach the navigator through this ref
const navigationRef = createNavigationContainerRef<RootTabParams>();
const NO_RELOADS: Record<ScreenKey, number> = { dashboard: 0, "work-orders": 0, repairs: 0, notifications: 0, profile: 0 };

function NavbarRefreshLine({ visible }: { visible: boolean }) {
  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!visible) {
      progress.setValue(0);
      return;
    }
    const animation = Animated.loop(
      Animated.timing(progress, {
        toValue: 1,
        duration: 900,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    animation.start();
    return () => animation.stop();
  }, [progress, visible]);

  if (!visible) return null;
  const translateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [-96, Dimensions.get("window").width],
  });
  return (
    <View style={styles.navbarRefreshTrack} pointerEvents="none">
      <Animated.View style={[styles.navbarRefreshSegment, { transform: [{ translateX }] }]} />
    </View>
  );
}

const syncService = new SyncService({
  apiBaseUrl: API_BASE_URL,
  getAccessToken: () => authService.getAccessToken(),
  onUnauthorized: () => authService.clearSession(),
});

/** Repairs' session (user, refresh signal, offline, permission keys) only for VRMS holders. */
function VrmsSessionGate({
  userId,
  enabled,
  refreshSignal,
  children,
}: {
  userId: string;
  enabled: boolean;
  refreshSignal: number;
  children: ReactNode;
}) {
  if (!enabled) return <>{children}</>;
  return (
    <VrmsSessionProvider userId={userId} refreshSignal={refreshSignal}>
      {children}
    </VrmsSessionProvider>
  );
}

export default function App() {
  const [startupStatus, setStartupStatus] = useState<
    "loading" | "ready" | "error"
  >("loading");
  const [startupError, setStartupError] = useState<string | null>(null);
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  // VRMS spec 0035, AC-2 and AC-3: the systems this person may use here, and their roles
  const [audienceState, setAudienceState] = useState<AudienceState | null>(null);
  const holdsVmms = Boolean(audienceState?.audiences.includes("VMMS"));
  const holdsVrms = Boolean(audienceState?.audiences.includes("VRMS"));
  // AC-3: VMMS's inbox (a VMMS call) only loads for a VMMS person
  const inbox = useNotifications(holdsVmms ? user?.id : undefined);
  const vmmsChief = holdsVmms && user?.roles.some((item) => item.system === "VMMS" && item.role === "CHIEF_MECHANIC");
  const fuelApprovals = useFuelApprovals(vmmsChief ? user?.id : undefined);
  // VRMS spec 0035, AC-15: VRMS's inbox beside it, for a VRMS person
  // Child 0002, tasks 8 and 9: the VRMS inbox grouped by ticket, and Repairs notification settings
  const vrmsGrouped = useVrmsInboxGrouped(user?.id, holdsVrms);
  const vrmsPreferences = useVrmsPreferences(Boolean(user) && holdsVrms);
  // Dark system navigation buttons on every light screen (the theme value alone leaves them white)
  useEffect(() => keepDarkNavigationButtons(), []);
  useEffect(() => applyDarkNavigationButtons(), [startupStatus, user]);
  const signOutSheet = useRef<SheetHandle>(null);
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [isPageRefreshing, setIsPageRefreshing] = useState(false);
  const [profileRefreshing, setProfileRefreshing] = useState(false);
  const [profilePullRefreshing, setProfilePullRefreshing] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  // AC-2: switching tabs keeps each tab's screen; a tab reloads only when tapped again or when
  // something opens a specific item in it (a work order from a notification, search or filter)
  const [reloadKeys, setReloadKeys] = useState(NO_RELOADS);
  const reloadTab = (key: ScreenKey) => setReloadKeys((keys) => ({ ...keys, [key]: keys[key] + 1 }));
  const focusedTab = useRef<ScreenKey | null>(null);
  const netOffline = useNetOffline();
  const workOrderPlates = useWorkOrderPlates(holdsVmms && Boolean(user), `${reloadKeys.dashboard}:${inbox.notifications.length}`);
  // A tab's loading line shows only while that tab is open (every visited tab stays mounted).
  // Stable per tab: VMMS's screens reload when this callback changes.
  const [loadingFor] = useState(() => {
    const make = (key: ScreenKey) => (loading: boolean) => {
      if (focusedTab.current === key) setIsPageRefreshing(loading);
    };
    const handlers: Record<ScreenKey, (loading: boolean) => void> = {
      dashboard: make("dashboard"),
      "work-orders": make("work-orders"),
      repairs: make("repairs"),
      notifications: make("notifications"),
      profile: make("profile"),
    };
    return (key: ScreenKey) => handlers[key];
  });
  const [dashboardWorkOrderFilter, setDashboardWorkOrderFilter] =
    useState<DashboardWorkOrderFilter | null>(null);
  useEffect(() => {
    let mounted = true;
    Promise.all([initializeDatabase(), authService.restoreSession()])
      .then(async ([, restoredUser]) => {
        if (!mounted) return;

        if (restoredUser) await prepareForUser(restoredUser.id).catch(() => undefined);
        if (!mounted) return;
        setUser(restoredUser);
        setStartupStatus("ready");
      })
      .catch((error) => {
        console.error("[App] Startup failed", error);
        if (mounted) {
          setStartupStatus("error");
          setStartupError(
            error instanceof Error ? error.message : String(error),
          );
        }
      });
    return () => {
      mounted = false;
      syncService.stopAutoSync();
    };
  }, []);

  useEffect(() => setMonitoringUser(user), [user]);

  /**
   * VRMS spec 0035 child 0001, AC-11: a sign out the person chose deletes the VRMS queue (they
   * were warned); one forced by the session ending keeps it for when they sign in again. Unsent
   * Maintenance work is kept the same way.
   */
  const logout = async (forced = false) => {
    syncService.stopAutoSync();
    try {
      // VRMS spec 0035, AC-18: drop this phone from VRMS push first; bounded, never blocks sign out
      const droppedRepairs = await unregisterPushDevice();
      const droppedMaintenance = await unregisterVmmsPushDevice();
      // Offline (or a dead session): the servers still hold this phone, so it drops its own token
      if (!droppedRepairs || !droppedMaintenance) await dropPushToken();
      await authService.recordLogout();
      await authService.clearSession();
      // Prevent one account from seeing another account's cached data.
      await clearUserData({ keepUnsentMaintenance: forced });
      if (!forced) await clearOutbox().catch(() => undefined);
    } finally {
      // S4: nothing from the person who left stays on screen (a toast about their work order)
      dismissNotify();
      setUser(null);
      setAudienceState(null);
      setReloadKeys(NO_RELOADS);
      pendingTicket.current = null;
      setIsSearchOpen(false);
    }
  };

  // Build 5 (B1): a Maintenance refresh the sign in service refused ends the session here too
  useEffect(() => subscribeSessionEnded(() => void logout(true)));

  useEffect(() => {
    setVrmsAuthHandlers({
      // AC-4: the lost system is dropped from the stored audiences, which the listener below shows
      onVrmsAccessLost: () => undefined,
      onSessionEnded: () => void logout(true),
    });
  });

  // AC-2 and AC-4: load the stored audiences for the signed in person and follow every change;
  // when a refused refresh leaves no system, the app signs out.
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    let active = true;
    void readAudienceState().then((state) => {
      if (active) setAudienceState(state);
    });
    const unsubscribe = subscribeAudiences((state, lost) => {
      if (!active) return;
      setAudienceState(state);
      if (lost && state.audiences.length === 0) {
        notify({ kind: "info", title: "Signed out", sub: "Your account no longer uses this app." });
        void logout(true);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
    // logout is recreated each render; the subscription only follows the person
  }, [userId]);

  // A push token drop owed by an offline sign out: retried at start and whenever the phone is online
  useEffect(
    () =>
      NetInfo.addEventListener((state) => {
        if (state.isConnected) void finishPushTokenDrop();
      }),
    [],
  );

  // VRMS spec 0035 child 0001, AC-4: the offline queue sends itself
  useOutboxSync(userId, holdsVrms);

  // VRMS spec 0035, AC-18: register this phone for VRMS push at every app start and sign in
  useEffect(() => {
    if (!userId || !holdsVrms) return;
    void registerPushDevice();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void registerIfNewlyAllowed();
    });
    return () => sub.remove();
  }, [userId, holdsVrms]);

  useEffect(() => {
    if (!userId) return;
    if (!holdsVmms) {
      void unregisterVmmsPushDevice();
      return;
    }
    void registerVmmsPushDevice().catch(() => undefined);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void registerVmmsPushDeviceIfAllowed();
    });
    return () => sub.remove();
  }, [userId, holdsVmms]);

  // AC-21: a tap on a VRMS push opens its ticket; one that arrives while open refreshes the list
  // Child 0002, AC-2: by name, on the Repairs stack; a tap before the navigator is ready waits for it
  const [repairsRefresh, setRepairsRefresh] = useState(0);
  // AC-10: the working on bar, above the tab bar on every tab
  const workingOn = useWorkingOn(userId && holdsVrms ? userId : null);
  usePushRouting(Boolean(userId) && holdsVrms, {
    onOpenTicket: (id) => openRepairsTicket(id),
    onVrmsPush: () => {
      setRepairsRefresh((n) => n + 1);
      void vrmsGrouped.refresh();
    },
  });
  // AC-2 and AC-4: the navigator is keyed by the audiences, so a gained or lost system rebuilds
  // the tabs and the app lands on its home tab (a lost system's open screens close with it)
  const audiencesKey = audienceState?.audiences.join(",");

  // Child 0001, AC-11: changes still waiting to send are named before the second tap
  const [unsentCount, setUnsentCount] = useState(0);
  const confirmLogout = () => {
    setUnsentCount(0);
    signOutSheet.current?.open();
    if (userId) {
      void unsentChanges(userId, holdsVrms).then(setUnsentCount).catch(() => undefined);
    }
  };

  const refreshProfile = async (fromPullToRefresh = false) => {
    if (profileRefreshing) return;
    setProfileRefreshing(true);
    if (fromPullToRefresh) setProfilePullRefreshing(true);
    setIsPageRefreshing(true);
    try {
      const refreshedUser = await authService.restoreSession();
      if (!refreshedUser) {
        throw new Error("Your session could not be restored. Please sign in again.");
      }
      setUser(refreshedUser);
    } catch (error) {
      notify({ kind: "err", title: "Couldn't refresh your profile", sub: error instanceof Error ? error.message : undefined });
    } finally {
      setProfileRefreshing(false);
      setProfilePullRefreshing(false);
      setIsPageRefreshing(false);
    }
  };

  const pendingTicket = useRef<string | null>(null);
  const openRepairsTicket = (ticketId: string) => {
    if (!navigationRef.isReady()) {
      pendingTicket.current = ticketId;
      return;
    }
    pendingTicket.current = null;
    navigationRef.navigate("repairs", ticketInTab(ticketId, "Repairs"));
  };
  const openPendingTicket = () => {
    if (pendingTicket.current) openRepairsTicket(pendingTicket.current);
  };

  const goToTab = (screen: ScreenKey) => {
    if (navigationRef.isReady()) navigationRef.navigate(screen);
  };

  /** Opens a tab from elsewhere in the app; it reloads, as a tab tap did before the navigator. */
  const navigateTo = (screen: ScreenKey, reload = true) => {
    setDashboardWorkOrderFilter(null);
    goToTab(screen);
    if (reload) reloadTab(screen);
    if (screen === "notifications") {
      if (holdsVmms) void inbox.refresh();
      void fuelApprovals.refresh();
      if (holdsVrms) void vrmsGrouped.refresh();
    }
    if (screen === "profile") void refreshProfile();
  };

  const openProfileScreen = (screen: "PersonalDetails" | "ChangePassword" | "DeleteAccount" | "RepairNotifications" | "VmmsNotificationSettings") => {
    if (navigationRef.isReady()) navigationRef.navigate("profile", { screen, initial: false });
  };

  const closeSearch = useCallback(() => setIsSearchOpen(false), []);

  // AC-32: a VRMS row marks its ticket's items read and pushes the ticket onto the Inbox stack
  const openVrmsGroup = (group: VrmsInboxGroup) => {
    if (!group.ticket) {
      // A notice with no ticket: mark that one item read
      if (!group.latest.isRead) {
        void vrmsApi
          .patch(`/vrms/notifications/inbox/${group.latest.id}/read`)
          .then(() => vrmsGrouped.refresh())
          .catch(() => undefined);
      }
      return;
    }
    void vrmsGrouped.markTicketRead(group.ticket.id);
    if (navigationRef.isReady()) {
      navigationRef.navigate("notifications", ticketInTab(group.ticket.id, "Inbox"));
    }
  };

  // AC-15: the next page comes from the system whose older items the list is waiting for
  const loadMoreNotifications = async () => {
    const { loadFrom } = buildInboxRows(
      { system: "VMMS", items: inbox.notifications, hasMore: inbox.hasMore },
      { system: "VRMS", items: vrmsGrouped.groups, hasMore: vrmsGrouped.hasMore },
    );
    await Promise.all([
      loadFrom.includes("VMMS") ? inbox.loadMore() : undefined,
      loadFrom.includes("VRMS") ? vrmsGrouped.loadMore() : undefined,
    ]);
  };

  // Row 76 (qa 2, 21): a work order is a stack screen, pushed onto the tab it is opened from, so
  // back returns there; from search it opens in Maintenance above the list
  const openWorkOrder = (scheduleId: string, tab: "dashboard" | "work-orders" | "notifications" = "work-orders") => {
    // Only a Maintenance person has work orders on this phone
    if (!holdsVmms || !navigationRef.isReady()) return;
    const from = tab === "dashboard" ? "Dashboard" : tab === "notifications" ? "Inbox" : undefined;
    navigationRef.navigate(tab, { screen: "WorkOrder", params: { workOrderId: scheduleId, from }, initial: false });
  };

  // S9: a notification may name a work order this person can't open (VMMS escalates an overdue
  // one to every chief mechanic), so it opens only when saved here for them; otherwise it says why
  const openNotificationWorkOrder = async (scheduleId: string, tab: "work-orders" | "notifications") => {
    if (!user) return false;
    const role = user.roles.some((item) => item.system === "VMMS" && item.role === "CHIEF_MECHANIC") ? "chiefMechanic" : "mechanic";
    // A notification only needs a fresh work-order assignment snapshot. A full sync can fail on
    // unrelated vehicle/checklist data and leave a valid notification target unavailable.
    const opens = await canOpenFromNotification(scheduleId, role, user.id, () => syncService.syncWorkOrders()).catch(() => false);
    if (opens) {
      openWorkOrder(scheduleId, tab);
      return true;
    }
    const { title, description } = notOpenableMessage(role);
    notify({ kind: "refused", title, sub: description });
    return false;
  };

  const openNotification = (notification: MaintenanceNotification) => {
    const scheduleId =
      notification.actionTarget?.type === "MAINTENANCE_SCHEDULE"
        ? notification.actionTarget.id
        : notification.scheduleId;
    if (scheduleId) {
      void openNotificationWorkOrder(scheduleId, "notifications").then((opened) => {
        // Keep stale or reassigned alerts unread so they do not disappear after a refused action.
        if (opened) void inbox.markRead(notification);
      });
    } else {
      void inbox.markRead(notification);
    }
  };

  const openPushWorkOrder = useEffectEvent((scheduleId: string) => {
    void openNotificationWorkOrder(scheduleId, "notifications");
  });
  const openPushInbox = useEffectEvent(() => navigateTo("notifications"));
  const refreshPushInbox = useEffectEvent(() => inbox.refresh());

  useEffect(() => {
    if (!userId || !holdsVmms) return;
    const openVmmsPush = (response: Notifications.NotificationResponse | null) => {
      const data = response?.notification.request.content.data as {
        system?: unknown;
        actionType?: unknown;
        actionTargetId?: unknown;
      } | undefined;
      if (data?.system !== "VMMS") return;
      Notifications.clearLastNotificationResponse();
      if (data.actionType === "MAINTENANCE_SCHEDULE" && typeof data.actionTargetId === "string") {
        openPushWorkOrder(data.actionTargetId);
      } else {
        openPushInbox();
      }
    };
    try { openVmmsPush(Notifications.getLastNotificationResponse()); } catch { /* no launch response */ }
    const tapped = Notifications.addNotificationResponseReceivedListener(openVmmsPush);
    const received = Notifications.addNotificationReceivedListener((notification) => {
      const data = notification.request.content.data as { system?: unknown } | undefined;
      if (data?.system === "VMMS") void refreshPushInbox();
    });
    return () => { tapped.remove(); received.remove(); };
  }, [userId, holdsVmms]);

  const openDashboardWorkOrders = (filter: DashboardWorkOrderFilter) => {
    setDashboardWorkOrderFilter(filter);
    // Back to the list itself, above any work order left open in Maintenance
    if (navigationRef.isReady()) navigationRef.navigate("work-orders", { screen: "WorkOrdersHome" });
    reloadTab("work-orders");
  };

  const renderContent = () => {
    if (startupStatus === "loading") {
      return (
        <View style={styles.centered}>
          <ActivityIndicator size="large" />
          <Text style={styles.message}>Preparing offline storage…</Text>
        </View>
      );
    }

    if (startupStatus === "error") {
      return (
        <View style={styles.centered}>
          <Text style={styles.error}>
            Unable to initialize offline storage.
          </Text>
          {startupError ? (
            <Text style={styles.errorDetails}>{startupError}</Text>
          ) : null}
        </View>
      );
    }

    if (!user) {
      if (showForgotPassword) {
        return (
          <ForgotPasswordScreen
            authService={authService}
            onBack={() => setShowForgotPassword(false)}
          />
        );
      }

      return (
        <LoginScreen
          authService={authService}
          onAuthenticated={(signedIn) => void prepareForUser(signedIn.id).catch(() => undefined).then(() => setUser(signedIn))}
          onForgotPassword={() => setShowForgotPassword(true)}
        />
      );
    }

    if (!audienceState) {
      return (
        <View style={styles.centered}>
          <ActivityIndicator size="large" />
        </View>
      );
    }

    const vmmsRole = user.roles.find((item) => item.system === "VMMS")?.role;
    const accessRole = vmmsRole === "CHIEF_MECHANIC" ? "chiefMechanic" : "mechanic";
    const profileRole = roleLine("profile", audienceState.audiences, audienceState.roles);

    // The search overlay and the sign out confirmation sit above every tab
    const shellOverlays = (
      <>
        {isSearchOpen ? (
          <SearchScreen
            user={user}
            accessRole={accessRole}
            notifications={inbox.notifications}
            notificationsError={inbox.error}
            onOpenWorkOrder={(id) => openWorkOrder(id)}
            onOpenNotification={(notification) => {
              if (notification.scheduleId) {
                void openNotificationWorkOrder(notification.scheduleId, "work-orders").then((opened) => {
                  if (opened) void inbox.markRead(notification);
                });
              } else {
                void inbox.markRead(notification);
                navigateTo("notifications");
              }
            }}
            onClose={closeSearch}
          />
        ) : null}

        <SignOutSheet
          ref={signOutSheet}
          unsent={unsentCount}
          onSignOut={() => {
            signOutSheet.current?.close();
            void logout();
          }}
          onCancel={() => signOutSheet.current?.close()}
        />
      </>
    );

    // Child 0002, AC-2: each tab's root screen draws this, inside its native stack
    const renderScreen = (key: Exclude<ScreenKey, "repairs">) => (
      <View style={styles.tabScreen}>
        {/* AC-1 and AC-3: a big title per tab; VMMS's search sits in its two tabs' title rows */}
        <TabTitle
          title={TAB_LABELS[key]}
          onSearch={holdsVmms && (key === "dashboard" || key === "work-orders") ? () => setIsSearchOpen(true) : undefined}
          offline={netOffline}
          searchLabel="Search work orders and notifications"
        />
        <NavbarRefreshLine visible={isPageRefreshing && focusedTab.current === key} />
        {key === "dashboard" && holdsVrms ? (
          <DashboardWithRepairs
            key={reloadKeys.dashboard}
            user={user}
            syncService={syncService}
            onLogout={() => logout()}
            onLoadingChange={loadingFor(key)}
            onOpenWorkOrders={openDashboardWorkOrders}
            onOpenWorkOrder={(id) => openWorkOrder(id, "dashboard")}
            onOpenTicket={(ticketId) =>
              navigationRef.isReady() &&
              navigationRef.navigate("dashboard", ticketInTab(ticketId, "Dashboard"))
            }
            onOpenToCheck={() => goToTab("repairs")}
          />
        ) : key === "dashboard" ? (
          <DashboardScreen
            key={reloadKeys.dashboard}
            user={user}
            syncService={syncService}
            onLogout={() => logout()}
            onLoadingChange={loadingFor(key)}
            onOpenWorkOrders={openDashboardWorkOrders}
            onOpenWorkOrder={(id) => openWorkOrder(id, "dashboard")}
          />
        ) : key === "work-orders" ? (
          <WorkOrderScreen
            key={reloadKeys["work-orders"]}
            accessRole={accessRole}
            user={user}
            initialDashboardFilter={dashboardWorkOrderFilter}
            syncService={syncService}
            onLoadingChange={loadingFor(key)}
          />
        ) : key === "notifications" ? (
          <NotificationsScreen
            key={reloadKeys.notifications}
            notifications={inbox.notifications}
            loading={inbox.loading || vrmsGrouped.loading}
            error={inbox.error}
            onRefresh={async () => {
              if (holdsVmms) await inbox.refresh();
            }}
            onLoadingChange={loadingFor(key)}
            fuel={
              vmmsChief
                ? { source: fuelApprovals, onOpen: () => navigationRef.isReady() && navigationRef.navigate("notifications", { screen: "FuelApprovals", initial: false }) }
                : undefined
            }
            onOpen={openNotification}
            unreadCount={(holdsVmms ? inbox.unreadCount : 0) + vrmsGrouped.unreadGroups}
            hasMore={inbox.hasMore}
            loadingMore={inbox.loadingMore || vrmsGrouped.loadingMore}
            onLoadMore={loadMoreNotifications}
            onMarkAllRead={async () => {
              if (holdsVmms) await inbox.markAllRead();
            }}
            showVmms={holdsVmms}
            offline={netOffline}
            plates={workOrderPlates}
            vrms={
              holdsVrms
                ? { inbox: vrmsGrouped, onOpen: openVrmsGroup, eventName: vrmsEventName, nowTag: vrmsNowTag }
                : undefined
            }
          />
        ) : (
          <ProfileScreen
            key={reloadKeys.profile}
            user={user}
            roleLine={[profileRole, [holdsVrms && "Repairs", holdsVmms && "Maintenance"].filter(Boolean).join(" and ")].filter(Boolean).join(" · ")}
            refreshing={profilePullRefreshing}
            onRefresh={() => void refreshProfile(true)}
            onPersonalDetails={() => openProfileScreen("PersonalDetails")}
            onPassword={() => openProfileScreen("ChangePassword")}
            onDeleteAccount={() => openProfileScreen("DeleteAccount")}
            repairs={holdsVrms ? { preferences: vrmsPreferences, onOpen: () => openProfileScreen("RepairNotifications") } : undefined}
            vmmsNotifications={holdsVmms}
            onVmmsNotifications={() => openProfileScreen("VmmsNotificationSettings")}
            onLogout={confirmLogout}
          />
        )}
      </View>
    );

    const renderShellBar = ({ state, navigation }: BottomTabBarProps) => {
      const shownScreen = state.routes[state.index].name as ScreenKey;
      const pressTab = (key: ScreenKey) => {
        if (key !== shownScreen) {
          navigateTo(key, false);
          return;
        }
        // AC-2: tapping the open tab returns to its root and starts it fresh
        const nested = state.routes[state.index].state;
        if (nested?.key && (nested.index ?? 0) > 0) {
          navigation.dispatch({ ...StackActions.popToTop(), target: nested.key });
        }
        navigateTo(key, true);
      };
      // AC-10 and AC-13: full screen flows (the ticket, Send, Edit steps, …) hide both bars
      const focused = state.routes[state.index].state;
      const leaf = focused?.routes[focused.index ?? 0]?.name;
      const fullScreen = (FULL_SCREEN_ROUTES as string[]).includes(leaf ?? "") || ["WorkOrder", "FuelApprovals", "PersonalDetails", "ChangePassword", "DeleteAccount"].includes(leaf ?? "");
      // Row 76: the Repairs continue bar only on the Dashboard's and Repairs' main screens
      const atTabRoot = (focused?.index ?? 0) === 0;
      const showWorkingOn = holdsVrms && atTabRoot && (shownScreen === "dashboard" || shownScreen === "repairs");
      return (
        <ShellTabBar
          tabs={visibleScreens(audienceState.audiences)}
          current={shownScreen}
          onPress={pressTab}
          inboxBadge={(holdsVmms ? inbox.unreadCount : 0) + vrmsGrouped.unreadGroups}
          hidden={fullScreen}
          above={
            showWorkingOn ? (
              <WorkingOnBar
                working={workingOn}
                onContinue={(ticketId) => navigation.navigate("repairs", ticketInTab(ticketId, "Repairs"))}
                onStart={workingOn?.onStart}
                onPause={workingOn?.onPause}
              />
            ) : null
          }
        />
      );
    };

    const syncFocusedTab = () => {
      const root = navigationRef.getRootState();
      const name = root?.routes[root.index]?.name as ScreenKey | undefined;
      if (name && name !== focusedTab.current) {
        focusedTab.current = name;
        setIsPageRefreshing(false);
      }
    };

    return (
      <View style={styles.shell}>
        <ShellRenderProvider
          value={{
            screen: renderScreen,
            repairNotifications: (goBack) => <RepairNotificationsScreen source={vrmsPreferences} onBack={goBack} />,
            vmmsNotificationSettings: (goBack) => <VmmsNotificationSettingsScreen role={user.roles.some((item) => item.system === "VMMS" && item.role === "CHIEF_MECHANIC") ? "CHIEF_MECHANIC" : "MECHANIC"} onBack={goBack} />,
            fuelApprovals: (goBack) => <FuelApprovalsScreen source={fuelApprovals} onBack={goBack} onRefresh={inbox.refresh} />,
            personalDetails: () => <PersonalDetailsScreen user={user} authService={authService} onSaved={setUser} />,
            changePassword: () => <ChangePasswordScreen authService={authService} />,
            deleteAccount: () => (
              <DeleteAccountScreen
                authService={authService}
                unsent={() => unsentChanges(user.id, holdsVrms)}
                onDeleted={() => {
                  // Every session already ended on the server: the phone forgets this person and their queue
                  void logout(false).then(() => notify({ kind: "info", title: "Your account is deleted", sub: "You're signed out on this phone." }));
                }}
              />
            ),
          }}
        >
          <WorkOrderDepsProvider value={{ accessRole, user, syncService }}>
          <VrmsSessionGate userId={user.id} enabled={holdsVrms} refreshSignal={repairsRefresh}>
          <NavigationContainer
            ref={navigationRef}
            onReady={() => {
              syncFocusedTab();
              openPendingTicket();
            }}
            onStateChange={syncFocusedTab}
          >
            <RootTabs
              key={audiencesKey}
              tabs={visibleScreens(audienceState.audiences)}
              home={homeScreen(audienceState.audiences)}
              tabBar={renderShellBar}
            />
          </NavigationContainer>
          </VrmsSessionGate>
          </WorkOrderDepsProvider>
        </ShellRenderProvider>

        {shellOverlays}
      </View>
    );
  };

  // Child 0002, AC-5: the gesture root, the sheet host and the toaster wrap the whole app
  return (
    <GestureHandlerRootView style={styles.safeArea}>
      {/* Edge to edge on Android: the window no longer resizes for the keyboard, so this measures it */}
      <KeyboardProvider>
      <SafeAreaProvider>
        <BottomSheetModalProvider>
          {/* Once ready, every screen takes its own insets (the sign in frame, the tab bar running under
              the phone's navigation bar, repairs' screens), so the root pads only before that */}
          <SafeAreaView style={styles.safeArea} edges={startupStatus === "ready" ? [] : undefined}>
            {renderContent()}
          </SafeAreaView>
          <ShellToaster />
        </BottomSheetModalProvider>
        {/* Light on the sign in screens' navy */}
        <StatusBar style={startupStatus === "ready" && !user ? "light" : "auto"} />
      </SafeAreaProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: "#f2f4f8" },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    backgroundColor: "#f2f4f8",
  },
  message: { marginTop: 12, color: "#64748b" },
  error: { color: "#ef4444", textAlign: "center" },
  errorDetails: { marginTop: 8, color: "#9b1c1c", textAlign: "center" },
  shell: { flex: 1, backgroundColor: "#f2f4f8" },
  tabScreen: { flex: 1, backgroundColor: "#f2f4f8" },
  navbarRefreshTrack: {
    height: 3,
    overflow: "hidden",
    backgroundColor: "rgba(212, 169, 63, 0.18)",
  },
  navbarRefreshSegment: {
    width: 96,
    height: 3,
    borderRadius: 2,
    backgroundColor: "#d4a93f",
  },
});

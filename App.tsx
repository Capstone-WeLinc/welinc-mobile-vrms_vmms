import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Animated,
  AppState,
  BackHandler,
  ActivityIndicator,
  Dimensions,
  Easing,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardAwareScrollView, KeyboardProvider } from "react-native-keyboard-controller";
import { BottomSheetModalProvider } from "@gorhom/bottom-sheet";
import { Toaster, toast } from "sonner-native";
import { NavigationContainer, StackActions, createNavigationContainerRef } from "@react-navigation/native";
import type { BottomTabBarProps } from "@react-navigation/bottom-tabs";

import {
  clearDatabase,
  getMaintenanceSchedules,
  getVehicles,
  initializeDatabase,
} from "./database/database";
import { DashboardScreen } from "./screens/DashboardScreen";
import { DashboardWithRepairs } from "./screens/DashboardWithRepairs";
import type { DashboardWorkOrderFilter } from "./screens/workOrderDashboardFilter";
import { MobilePageHeader } from "./components/MobilePageHeader";
import { LoginScreen } from "./screens/LoginScreen";
import { ForgotPasswordScreen } from "./screens/ForgotPasswordScreen";
import { SplashScreen } from "./screens/SplashScreen";
import { PhoneNumberField } from "./screens/PhoneNumberField";
import { NotificationsScreen } from "./screens/NotificationsScreen";
import { useNotifications } from "./services/useNotifications";
import { WorkOrderScreen } from "./screens/WorkOrderScreen";
import {
  API_BASE_URL,
  AuthService,
  type AuthenticatedUser,
} from "./services/AuthService";
import type { MaintenanceNotification } from "./services/NotificationService";
import {
  buildNotificationSearchItems,
  buildWorkOrderSearchItems,
  filterGlobalSearchItems,
  getGlobalSearchDestination,
  type GlobalSearchItem,
  type WorkOrderSearchItem,
} from "./services/globalSearch";
import { useSearchHistory } from "./services/useSearchHistory";
import { isValidPhoneNumber, normalizePhoneNumber } from "./services/phoneNumber";
import { SyncService } from "./services/SyncService";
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
import { clearVrmsData } from "./vrms/repositories/ticketCache";
import { clearOutbox, waitingCount } from "./vrms/repositories/outbox";
import { useOutboxSync } from "./vrms/sync/useOutboxSync";
import {
  FULL_SCREEN_ROUTES,
  VrmsSessionProvider,
  WorkingOnBar,
  clearVrmsPreferences,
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
import { buildInboxRows, type VrmsInboxGroup } from "./services/inboxRows";
import { repairsSummary } from "./services/repairNotifications";
import { RepairNotificationsScreen } from "./screens/RepairNotificationsScreen";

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

function FieldLabel({ children, required = false }: { children: string; required?: boolean }) {
  return (
    <Text style={styles.fieldLabel}>
      {children}
      {required ? <Text style={styles.requiredMark}> *</Text> : null}
    </Text>
  );
}

function ConfirmationDialog({
  visible,
  title,
  message,
  confirmLabel,
  variant,
  onConfirm,
  onCancel,
}: {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  variant: "primary" | "danger";
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onCancel}
    >
      <View style={styles.confirmationBackdrop}>
        <View style={styles.confirmationDialog}>
          <Text style={styles.confirmationTitle}>{title}</Text>
          <View style={styles.confirmationDivider} />
          <Text style={styles.confirmationMessage}>{message}</Text>

          <View style={styles.confirmationActions}>
            <TouchableOpacity
              style={[
                styles.confirmationButton,
                variant === "danger"
                  ? styles.confirmationDangerButton
                  : styles.confirmationPrimaryButton,
              ]}
              onPress={onConfirm}
            >
              <Text style={styles.confirmationPrimaryText}>{confirmLabel}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.confirmationButton, styles.confirmationSecondaryButton]}
              onPress={onCancel}
            >
              <Text style={styles.confirmationSecondaryText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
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
  // VRMS spec 0035, AC-15: VRMS's inbox beside it, for a VRMS person
  // Child 0002, tasks 8 and 9: the VRMS inbox grouped by ticket, and Repairs notification settings
  const vrmsGrouped = useVrmsInboxGrouped(user?.id, holdsVrms);
  const vrmsPreferences = useVrmsPreferences(Boolean(user) && holdsVrms);
  const globalSearchHistory = useSearchHistory(user?.id, "global");
  const [notificationOrderId, setNotificationOrderId] = useState<string | null>(null);
  const [selectedWorkOrderId, setSelectedWorkOrderId] = useState<string | null>(null);
  const [profileForm, setProfileForm] = useState({
    firstName: "",
    lastName: "",
    email: "",
    contact: "",
  });
  const [profileMessage, setProfileMessage] = useState<string | null>(null);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileEditing, setProfileEditing] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [confirmation, setConfirmation] = useState<"logout" | null>(null);
  const [passwordForm, setPasswordForm] = useState({
    current: "",
    next: "",
    confirm: "",
  });
  const [showSplash, setShowSplash] = useState(true);
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [isPageRefreshing, setIsPageRefreshing] = useState(false);
  const [profileRefreshing, setProfileRefreshing] = useState(false);
  const [profilePullRefreshing, setProfilePullRefreshing] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchWorkOrderItems, setSearchWorkOrderItems] = useState<
    WorkOrderSearchItem[]
  >([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  // AC-2: switching tabs keeps each tab's screen; a tab reloads only when tapped again or when
  // something opens a specific item in it (a work order from a notification, search or filter)
  const [reloadKeys, setReloadKeys] = useState(NO_RELOADS);
  const reloadTab = (key: ScreenKey) => setReloadKeys((keys) => ({ ...keys, [key]: keys[key] + 1 }));
  const focusedTab = useRef<ScreenKey | null>(null);
  // A VMMS work order opened from the Inbox: Android back returns to the Inbox, not the home tab
  const returnToTab = useRef<ScreenKey | null>(null);
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      const back = returnToTab.current;
      if (focusedTab.current !== "work-orders" || !back || !navigationRef.isReady()) return false;
      returnToTab.current = null;
      navigationRef.navigate(back);
      return true;
    });
    return () => sub.remove();
  }, []);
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
  const hasPasswordInput = Object.values(passwordForm).some((value) => value.length > 0);
  const passwordFormComplete = Boolean(
    passwordForm.current && passwordForm.next && passwordForm.confirm &&
      passwordForm.next === passwordForm.confirm,
  );

  useEffect(() => {
    if (!isSearchOpen || !user) return;
    let active = true;
    void Promise.all([getMaintenanceSchedules(), getVehicles()])
      .then(([schedules, vehicles]) => {
        if (!active) return;
        const role =
          user.roles.find((item) => item.system === "VMMS")?.role ===
          "CHIEF_MECHANIC"
            ? "chiefMechanic"
            : "mechanic";
        setSearchWorkOrderItems(
          buildWorkOrderSearchItems(schedules, vehicles, user.id, role),
        );
      })
      .catch((error: unknown) => {
        if (!active) return;
        setSearchWorkOrderItems([]);
        setSearchError(
          error instanceof Error && error.message.trim()
            ? error.message
            : "Unable to load cached work orders for search.",
        );
      })
      .finally(() => {
        if (active) setSearchLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isSearchOpen, user]);

  useEffect(() => {
    if (!user) return;

    const nameParts = user.name.trim().split(/\s+/);
    // Keep the profile edit form in sync when the authenticated user changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setProfileForm({
      firstName: nameParts[0] ?? "",
      lastName: nameParts.slice(1).join(" "),
      email: user.email,
      contact: user.contact ?? "",
    });
  }, [user]);

  useEffect(() => {
    let mounted = true;
    Promise.all([initializeDatabase(), authService.restoreSession()])
      .then(async ([, restoredUser]) => {
        if (!mounted) return;

        setUser(restoredUser);
        if (restoredUser) {
          const nameParts = restoredUser.name.trim().split(/\s+/);
          setProfileForm({
            firstName: nameParts[0] ?? "",
            lastName: nameParts.slice(1).join(" "),
            email: restoredUser.email,
            contact: restoredUser.contact ?? "",
          });
        }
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

  /**
   * VRMS spec 0035 child 0001, AC-11: a sign out the person chose deletes the VRMS queue (they
   * were warned); one forced by the session ending keeps it for when they sign in again.
   */
  const logout = async (forced = false) => {
    syncService.stopAutoSync();
    try {
      // VRMS spec 0035, AC-18: drop this phone from VRMS push first; bounded, never blocks sign out
      await unregisterPushDevice();
      await authService.recordLogout();
      await authService.clearSession();
      // Prevent one account from seeing another account's cached data.
      await clearDatabase();
      await clearVrmsData();
      clearVrmsPreferences();
      if (!forced) await clearOutbox().catch(() => undefined);
    } finally {
      setUser(null);
      setAudienceState(null);
      setReloadKeys(NO_RELOADS);
      pendingTicket.current = null;
      setIsSearchOpen(false);
      setSearchQuery("");
      setSearchWorkOrderItems([]);
      setSearchError(null);
      setSearchLoading(false);
    }
  };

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
        toast("Signed out", { description: "Your account no longer uses this app." });
        void logout(true);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
    // logout is recreated each render; the subscription only follows the person
  }, [userId]);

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
    setConfirmation("logout");
    if (userId && holdsVrms) {
      void waitingCount(userId).then(setUnsentCount).catch(() => undefined);
    }
  };

  const closeConfirmation = () => {
    setConfirmation(null);
  };

  const saveProfile = async () => {
    if (!user || profileSaving) return;

    const name = `${profileForm.firstName.trim()} ${profileForm.lastName.trim()}`.trim();
    if (
      !profileForm.firstName.trim() ||
      !profileForm.lastName.trim()
    ) {
      setProfileMessage("Complete all required personal details.");
      return;
    }

    if (profileForm.contact.trim() && !isValidPhoneNumber(profileForm.contact)) {
      setProfileMessage("Enter a Philippine mobile number: +639171234567 or 09171234567.");
      return;
    }

    setProfileSaving(true);
    setProfileMessage(null);
    try {
      const updatedUser = await authService.updateOwnProfile({
        name,
        contact: normalizePhoneNumber(profileForm.contact) || null,
      });
      setUser(updatedUser);
      setProfileForm({
        firstName: updatedUser.name.trim().split(/\s+/)[0] ?? "",
        lastName: updatedUser.name.trim().split(/\s+/).slice(1).join(" "),
        email: updatedUser.email,
        contact: updatedUser.contact ?? "",
      });
      setProfileMessage("Personal details saved.");
      setProfileEditing(false);
      setTimeout(() => setProfileMessage(null), 2500);
    } catch (error) {
      setProfileMessage(
        error instanceof Error ? error.message : "Unable to save personal details.",
      );
    } finally {
      setProfileSaving(false);
    }
  };

  const validatePasswordForm = async () => {
    if (!passwordForm.current || !passwordForm.next || !passwordForm.confirm) {
      setPasswordMessage("Complete all required password fields.");
      return;
    }
    if (passwordForm.next !== passwordForm.confirm) {
      setPasswordMessage("New password and confirmation must match.");
      return;
    }
    if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/.test(passwordForm.next)) {
      setPasswordMessage("Password must be at least 8 characters and include uppercase, lowercase, number, and special character.");
      return;
    }
    if (passwordSaving || !user) return;

    setPasswordSaving(true);
    setPasswordMessage(null);
    try {
      await authService.changeOwnPassword({
        currentPassword: passwordForm.current,
        newPassword: passwordForm.next,
        confirmPassword: passwordForm.confirm,
      });
      setPasswordForm({ current: "", next: "", confirm: "" });
      setPasswordMessage("Password updated successfully.");
    } catch (error) {
      setPasswordMessage(error instanceof Error ? error.message : "Unable to update password.");
    } finally {
      setPasswordSaving(false);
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
      setProfileMessage(null);
    } catch (error) {
      setProfileMessage(error instanceof Error ? error.message : "Unable to refresh your profile.");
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
    navigationRef.navigate("repairs", { screen: "Ticket", params: { ticketId, from: "Repairs" } });
  };
  const openPendingTicket = () => {
    if (pendingTicket.current) openRepairsTicket(pendingTicket.current);
  };

  const goToTab = (screen: ScreenKey) => {
    if (navigationRef.isReady()) navigationRef.navigate(screen);
  };

  /** Opens a tab from elsewhere in the app; it reloads, as a tab tap did before the navigator. */
  const navigateTo = (screen: ScreenKey, reload = true) => {
    setNotificationOrderId(null);
    setSelectedWorkOrderId(null);
    setDashboardWorkOrderFilter(null);
    goToTab(screen);
    if (reload) reloadTab(screen);
    if (screen === "notifications") {
      if (holdsVmms) void inbox.refresh();
      if (holdsVrms) void vrmsGrouped.refresh();
    }
    if (screen === "profile") void refreshProfile();
  };

  const openGlobalSearch = () => {
    setSearchQuery("");
    setSearchWorkOrderItems([]);
    setSearchError(null);
    setSearchLoading(true);
    setIsSearchOpen(true);
  };

  const closeGlobalSearch = () => {
    setIsSearchOpen(false);
    setSearchQuery("");
    setSearchLoading(false);
    setSearchError(null);
  };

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
      navigationRef.navigate("notifications", { screen: "Ticket", params: { ticketId: group.ticket.id, from: "Inbox" } });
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

  const openWorkOrder = (scheduleId: string) => {
    setNotificationOrderId(scheduleId);
    setSelectedWorkOrderId(scheduleId);
    setDashboardWorkOrderFilter(null);
    goToTab("work-orders");
    reloadTab("work-orders");
  };

  const openNotification = (notification: MaintenanceNotification) => {
    void inbox.markRead(notification);
    const scheduleId =
      notification.actionTarget?.type === "MAINTENANCE_SCHEDULE"
        ? notification.actionTarget.id
        : notification.scheduleId;
    if (scheduleId) {
      openWorkOrder(scheduleId);
      returnToTab.current = "notifications";
    }
  };

  const openDashboardWorkOrders = (filter: DashboardWorkOrderFilter) => {
    setNotificationOrderId(null);
    setSelectedWorkOrderId(null);
    setDashboardWorkOrderFilter(filter);
    goToTab("work-orders");
    reloadTab("work-orders");
  };

  const globalSearchItems: GlobalSearchItem[] = [
    ...searchWorkOrderItems,
    ...buildNotificationSearchItems(inbox.notifications),
  ];
  const filteredSearchResults = filterGlobalSearchItems(
    globalSearchItems,
    searchQuery,
  );
  const handleGlobalSearchResult = async (item: GlobalSearchItem) => {
    const historySaved = await globalSearchHistory.recordSearch(searchQuery);
    if (!historySaved) {
      toast("Search history unavailable", {
        description: "The result will open, but this search could not be saved.",
      });
    }
    const destination = getGlobalSearchDestination(item);
    if (item.kind === "notification") void inbox.markRead(item.notification);
    closeGlobalSearch();

    if (destination.screen === "work-orders") {
      setNotificationOrderId(destination.workOrderId);
      setSelectedWorkOrderId(destination.workOrderId);
      setDashboardWorkOrderFilter(null);
      goToTab("work-orders");
      reloadTab("work-orders");
    } else {
      navigateTo("notifications");
    }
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

    if (showSplash) {
      return <SplashScreen onContinue={() => setShowSplash(false)} />;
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
          onAuthenticated={setUser}
          onBack={() => setShowSplash(true)}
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
          <SafeAreaView edges={["top", "bottom"]} style={styles.searchOverlay}>
            <View style={styles.searchSheet}>
              <View style={styles.searchHeaderRow}>
                <Text style={styles.searchTitle}>Global Search</Text>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Close global search"
                  onPress={closeGlobalSearch}
                >
                  <Text style={styles.searchClose}>Close</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.searchInputWrap}>
                <Svg width={16} height={16} viewBox="0 0 24 24" fill="none" style={styles.searchInputIcon}>
                  <Circle cx="11" cy="11" r="5.5" stroke="#D4A93F" strokeWidth={2} />
                  <Path d="M16 16L21 21" stroke="#D4A93F" strokeWidth={2} strokeLinecap="round" />
                </Svg>
                <TextInput
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  onSubmitEditing={() => void globalSearchHistory.recordSearch(searchQuery)}
                  placeholder="Search work orders, vehicles, notifications..."
                  placeholderTextColor="#94a3b8"
                  style={styles.searchInput}
                  autoFocus
                  returnKeyType="search"
                />
                {searchQuery ? (
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Clear search text"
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

              {globalSearchHistory.error ? (
                <Text accessibilityRole="alert" style={styles.searchError}>
                  {globalSearchHistory.error}
                </Text>
              ) : null}

              <ScrollView style={styles.searchResults} showsVerticalScrollIndicator={false}>
                {!searchQuery.trim() ? (
                  <View style={styles.searchHistorySection}>
                    <View style={styles.searchHistoryHeader}>
                      <Text style={styles.searchHistoryHeading}>Recent searches</Text>
                      {globalSearchHistory.items.length > 0 ? (
                        <TouchableOpacity
                          accessibilityRole="button"
                          accessibilityLabel="Clear global search history"
                          onPress={() => void globalSearchHistory.clearHistory()}
                          style={styles.searchHistoryClear}
                        >
                          <Text style={styles.searchHistoryClearText}>Clear</Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                    {globalSearchHistory.loading ? (
                      <ActivityIndicator color="#1a1f6e" style={styles.searchLoading} />
                    ) : globalSearchHistory.error ? null : globalSearchHistory.items.length > 0 ? (
                      globalSearchHistory.items.map((query, index) => (
                        <TouchableOpacity
                          key={`${query}-${index}`}
                          accessibilityRole="button"
                          accessibilityLabel={`Search again for ${query}`}
                          onPress={() => setSearchQuery(query)}
                          style={styles.searchHistoryItem}
                        >
                          <Text numberOfLines={1} style={styles.searchHistoryText}>
                            {query}
                          </Text>
                        </TouchableOpacity>
                      ))
                    ) : (
                      <Text style={styles.searchStatus}>No recent searches yet.</Text>
                    )}
                  </View>
                ) : null}
                {searchLoading || inbox.loading ? (
                  <ActivityIndicator
                    accessibilityLabel="Loading search results"
                    accessibilityRole="progressbar"
                    color="#1a1f6e"
                    style={styles.searchLoading}
                  />
                ) : null}
                {searchError ? (
                  <Text accessibilityRole="alert" style={styles.searchError}>
                    {searchError}
                  </Text>
                ) : null}
                {inbox.error ? (
                  <Text accessibilityRole="alert" style={styles.searchError}>
                    {inbox.error}
                  </Text>
                ) : null}
                {!searchQuery.trim() && !searchLoading ? (
                  <Text style={styles.searchStatus}>
                    Search your work orders and notifications.
                  </Text>
                ) : null}
                {searchQuery.trim() ? (
                  filteredSearchResults.length > 0 ? (
                    filteredSearchResults.map((item) => (
                      <TouchableOpacity
                        key={item.id}
                        accessibilityRole="button"
                        accessibilityLabel={`${item.title}. ${
                          item.kind === "work-order" ? "Work order" : "Notification"
                        }. ${item.detail}`}
                        onPress={() => void handleGlobalSearchResult(item)}
                        style={styles.searchResultItem}
                      >
                        <Text style={styles.searchResultTitle}>{item.title}</Text>
                        <Text style={styles.searchResultCategory}>
                          {item.kind === "work-order" ? "Work Orders" : "Notifications"}
                        </Text>
                        <Text style={styles.searchResultDetail}>{item.detail}</Text>
                      </TouchableOpacity>
                    ))
                  ) : !searchLoading &&
                    !inbox.loading &&
                    !searchError &&
                    !inbox.error ? (
                    <Text style={styles.searchEmpty}>No results found.</Text>
                  ) : null
                ) : null}
              </ScrollView>
            </View>
          </SafeAreaView>
        ) : null}

        <ConfirmationDialog
          visible={confirmation !== null}
          title="Confirm sign out"
          message={
            unsentCount > 0
              ? `${unsentCount === 1 ? "1 change hasn't" : `${unsentCount} changes haven't`} been sent. Signing out deletes ${unsentCount === 1 ? "it" : "them"}.`
              : "Are you sure you want to sign out of your account?"
          }
          confirmLabel="Sign out"
          variant="danger"
          onConfirm={() => {
            closeConfirmation();
            void logout();
          }}
          onCancel={closeConfirmation}
        />
      </>
    );

    // Child 0002, AC-2: each tab's root screen draws this, inside its native stack
    const renderScreen = (key: Exclude<ScreenKey, "repairs">) => (
      <View style={styles.tabScreen}>
        {/* AC-1 and AC-3: a big title per tab; VMMS's search sits in its two tabs' title rows */}
        <TabTitle
          title={TAB_LABELS[key]}
          onSearch={holdsVmms && (key === "dashboard" || key === "work-orders") ? openGlobalSearch : undefined}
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
            onOpenWorkOrder={openWorkOrder}
            onOpenTicket={(ticketId) =>
              navigationRef.isReady() &&
              navigationRef.navigate("dashboard", { screen: "Ticket", params: { ticketId, from: "Dashboard" } })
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
            onOpenWorkOrder={openWorkOrder}
          />
        ) : key === "work-orders" ? (
          <WorkOrderScreen
            key={reloadKeys["work-orders"]}
            accessRole={accessRole}
            user={user}
            initialOrderId={notificationOrderId}
            initialSelectedOrderId={selectedWorkOrderId}
            initialDashboardFilter={dashboardWorkOrderFilter}
            onSelectedOrderChange={setSelectedWorkOrderId}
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
            accessRole={accessRole}
            onOpen={openNotification}
            unreadCount={inbox.unreadCount + vrmsGrouped.unreadGroups}
            totalCount={inbox.totalCount + vrmsGrouped.groups.length}
            hasMore={inbox.hasMore}
            loadingMore={inbox.loadingMore || vrmsGrouped.loadingMore}
            onLoadMore={loadMoreNotifications}
            onMarkAllRead={async () => {
              if (holdsVmms) await inbox.markAllRead();
            }}
            showVmms={holdsVmms}
            vrms={
              holdsVrms
                ? { inbox: vrmsGrouped, onOpen: openVrmsGroup, eventName: vrmsEventName, nowTag: vrmsNowTag }
                : undefined
            }
          />
        ) : (
          <KeyboardAwareScrollView
            key={reloadKeys.profile}
            style={styles.profileScroll}
            contentContainerStyle={styles.profileContent}
            refreshControl={
              <RefreshControl
                refreshing={profilePullRefreshing}
                onRefresh={() => void refreshProfile(true)}
                colors={["#1a1f6e", "#d4a93f"]}
                tintColor="#1a1f6e"
                progressBackgroundColor="#ffffff"
              />
            }
          >
            <MobilePageHeader title="Profile" subtitle="Manage your account information and security" />
            <View style={styles.profileTopCard}>
              <View style={styles.profileHeaderRow}>
                <View style={styles.profileAvatar}>
                  <Text style={styles.profileAvatarText}>
                    {user.name
                      .split(" ")
                      .map((part) => part[0])
                      .slice(0, 2)
                      .join("")
                      .toUpperCase() || "VM"}
                  </Text>
                </View>

                <View style={styles.profileIdentity}>
                  <Text style={styles.profileName}>{user.name}</Text>
                  {profileRole ? <Text style={styles.profileRole}>{profileRole}</Text> : null}
                </View>
              </View>

              <View style={styles.profileInfoList}>
                <View style={styles.profileInfoRow}>
                  <Text style={styles.profileInfoLabel}>Email</Text>
                  <Text style={styles.profileInfoValue}>{user.email}</Text>
                </View>
                <View style={styles.profileInfoRow}>
                  <Text style={styles.profileInfoLabel}>Phone</Text>
                  <Text style={styles.profileInfoValue}>
                    {user.contact ? user.contact : "No phone on record"}
                  </Text>
                </View>
              </View>
            </View>

            <View style={styles.settingsCard}>
              <Text style={styles.cardTitle}>Personal details</Text>

              <View style={styles.formGrid}>
                <View style={styles.formFieldHalf}>
                  <FieldLabel required>First name</FieldLabel>
                  <TextInput
                    style={styles.textInput}
                    editable={profileEditing}
                    value={profileForm.firstName}
                    onChangeText={(firstName) => {
                      setProfileForm((current) => ({ ...current, firstName }));
                      setProfileMessage(null);
                    }}
                    autoCapitalize="words"
                  />
                </View>

                <View style={styles.formFieldHalf}>
                  <FieldLabel required>Last name</FieldLabel>
                  <TextInput
                    style={styles.textInput}
                    editable={profileEditing}
                    value={profileForm.lastName}
                    onChangeText={(lastName) => {
                      setProfileForm((current) => ({ ...current, lastName }));
                      setProfileMessage(null);
                    }}
                    autoCapitalize="words"
                  />
                </View>
              </View>

              <View style={styles.formGrid}>
                <View style={styles.formFieldHalf}>
                  <FieldLabel>Email</FieldLabel>
                  <TextInput
                    style={styles.textInput}
                    editable={false}
                    value={profileForm.email}
                    autoCapitalize="none"
                    keyboardType="email-address"
                  />
                </View>

                <View style={styles.formFieldHalf}>
                  <FieldLabel>Mobile number</FieldLabel>
                  <PhoneNumberField editable={profileEditing} value={profileForm.contact} onChange={(contact) => {
                    setProfileForm((current) => ({ ...current, contact }));
                    setProfileMessage(null);
                  }} />
                </View>
              </View>

              {profileMessage ? (
                <Text
                  style={
                    profileMessage === "Personal details saved."
                      ? styles.profileSuccess
                      : styles.profileError
                  }
                >
                  {profileMessage}
                </Text>
              ) : null}

              {profileEditing ? (
                <View style={styles.actionRowRight}>
                  <TouchableOpacity
                    style={styles.cancelButton}
                    onPress={() => {
                      const nameParts = user.name.trim().split(/\s+/);
                      setProfileForm({
                        firstName: nameParts[0] ?? "",
                        lastName: nameParts.slice(1).join(" "),
                        email: user.email,
                        contact: user.contact ?? "",
                      });
                      setProfileMessage(null);
                      setProfileEditing(false);
                    }}
                    disabled={profileSaving}
                  >
                    <Text style={styles.cancelButtonText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.primaryButton, profileSaving && styles.disabledButton]}
                    onPress={() => void saveProfile()}
                    disabled={profileSaving}
                  >
                    <Text style={styles.primaryButtonText}>
                      {profileSaving ? "Saving..." : "Save changes"}
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={styles.actionRowRight}>
                  <TouchableOpacity
                    style={styles.primaryButton}
                    onPress={() => {
                      setProfileMessage(null);
                      setProfileEditing(true);
                    }}
                  >
                    <Text style={styles.primaryButtonText}>Edit</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>

            <View style={styles.settingsCard}>
              <Text style={styles.cardTitle}>Password & security</Text>

              <FieldLabel required>Current password</FieldLabel>
              <TextInput
                style={styles.textInput}
                value={passwordForm.current}
                onChangeText={(current) => {
                  setPasswordForm((form) => ({ ...form, current }));
                  setPasswordMessage(null);
                }}
                placeholder="Enter current password"
                placeholderTextColor="#94a3b8"
                secureTextEntry
              />

              <View style={styles.formGrid}>
                <View style={styles.formFieldHalf}>
                  <FieldLabel required>New password</FieldLabel>
                  <TextInput
                    style={styles.textInput}
                    value={passwordForm.next}
                    onChangeText={(next) => {
                      setPasswordForm((form) => ({ ...form, next }));
                      setPasswordMessage(null);
                    }}
                    placeholder="New password"
                    placeholderTextColor="#94a3b8"
                    secureTextEntry
                  />
                </View>

                <View style={styles.formFieldHalf}>
                  <FieldLabel required>Confirm new password</FieldLabel>
                  <TextInput
                    style={styles.textInput}
                    value={passwordForm.confirm}
                    onChangeText={(confirm) => {
                      setPasswordForm((form) => ({ ...form, confirm }));
                      setPasswordMessage(null);
                    }}
                    placeholder="Confirm"
                    placeholderTextColor="#94a3b8"
                    secureTextEntry
                  />
                </View>
              </View>

              {passwordMessage ? (
                <Text
                  style={
                    passwordMessage === "Password updated successfully."
                      ? styles.profileSuccess
                      : styles.profileError
                  }
                >
                  {passwordMessage}
                </Text>
              ) : null}

              {hasPasswordInput ? (
                <View style={styles.actionRowRight}>
                  <TouchableOpacity
                    style={styles.cancelButton}
                    onPress={() => {
                      setPasswordForm({ current: "", next: "", confirm: "" });
                      setPasswordMessage(null);
                    }}
                    disabled={passwordSaving}
                  >
                    <Text style={styles.cancelButtonText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.primaryButton, (!passwordFormComplete || passwordSaving) && styles.disabledButton]}
                    onPress={() => void validatePasswordForm()}
                    disabled={!passwordFormComplete || passwordSaving}
                  >
                    <Text style={styles.primaryButtonText}>{passwordSaving ? "Updating..." : "Update"}</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
            </View>

            {/* AC-33: one Repairs row under Notifications, opening Repair notifications */}
            {holdsVrms ? (
              <View style={styles.profileTopCard}>
                <Text style={styles.notificationSectionTitle}>Notifications</Text>
                <TouchableOpacity
                  accessibilityRole="button"
                  style={styles.notificationRow}
                  onPress={() => navigationRef.isReady() && navigationRef.navigate("profile", { screen: "RepairNotifications" })}
                >
                  <View style={styles.flexOne}>
                    <Text style={styles.notificationRowTitle}>Repairs</Text>
                    <Text style={styles.notificationRowSummary}>
                      {vrmsPreferences.view ? repairsSummary(vrmsPreferences.view) : vrmsPreferences.error ? "Couldn't load. Tap to retry." : "Loading…"}
                    </Text>
                  </View>
                  <Text style={styles.notificationRowChevron}>›</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            <TouchableOpacity
              style={styles.logoutButton}
              onPress={confirmLogout}
              activeOpacity={0.9}
            >
              <Text style={styles.logoutButtonText}>Log out</Text>
            </TouchableOpacity>
          </KeyboardAwareScrollView>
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
      const fullScreen = (FULL_SCREEN_ROUTES as string[]).includes(leaf ?? "");
      return (
        <ShellTabBar
          tabs={visibleScreens(audienceState.audiences)}
          current={shownScreen}
          onPress={pressTab}
          inboxBadge={inbox.unreadCount + vrmsGrouped.unreadGroups}
          hidden={fullScreen}
          above={
            holdsVrms ? (
              <WorkingOnBar
                working={workingOn}
                onContinue={(ticketId) => navigation.navigate("repairs", { screen: "Ticket", params: { ticketId, from: "Repairs" } })}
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
        if (name !== "work-orders") returnToTab.current = null;
        setIsPageRefreshing(false);
      }
    };

    return (
      <View style={styles.shell}>
        <ShellRenderProvider
          value={{
            screen: renderScreen,
            repairNotifications: (goBack) => <RepairNotificationsScreen source={vrmsPreferences} onBack={goBack} />,
          }}
        >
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
          {/* Signed in, every screen takes its own insets (the tab bar runs under the phone's
              navigation bar, repairs' screens pad themselves), so the root pads only before that */}
          <SafeAreaView style={styles.safeArea} edges={user && startupStatus !== "loading" && startupStatus !== "error" && !showSplash ? [] : undefined}>
            {renderContent()}
          </SafeAreaView>
          <Toaster
            position="bottom-center"
            offset={96}
            toastOptions={{
              style: { backgroundColor: "#0f1445", borderColor: "#0f1445" },
              titleStyle: { color: "#ffffff" },
              descriptionStyle: { color: "#cbd5e1" },
              actionButtonStyle: { backgroundColor: "#e8b800" },
              actionButtonTextStyle: { color: "#0f1445", fontWeight: "700" },
            }}
          />
        </BottomSheetModalProvider>
        <StatusBar style="auto" />
      </SafeAreaProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: "#f1f5f9" },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    backgroundColor: "#f1f5f9",
  },
  message: { marginTop: 12, color: "#64748b" },
  error: { color: "#ef4444", textAlign: "center" },
  errorDetails: { marginTop: 8, color: "#9b1c1c", textAlign: "center" },
  shell: { flex: 1, backgroundColor: "#f1f5f9" },
  tabScreen: { flex: 1, backgroundColor: "#f1f5f9" },
  flexOne: { flex: 1 },
  notificationSectionTitle: { fontSize: 13, fontWeight: "700", color: "#475569", textTransform: "uppercase", letterSpacing: 0.4 },
  notificationRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingVertical: 8 },
  notificationRowTitle: { fontSize: 16, fontWeight: "600", color: "#0f172a" },
  notificationRowSummary: { fontSize: 13, color: "#64748b", marginTop: 2 },
  notificationRowChevron: { fontSize: 24, color: "#94a3b8" },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 8,
    backgroundColor: "#ffffff",
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
  },
  headerTitleBlock: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flex: 1,
  },
  logo: { width: 45, height: 45 },
  headerTextBlock: { flex: 1 },
  title: { fontSize: 16, fontWeight: "800", color: "#1a1f6e" },
  userName: { fontSize: 12, fontWeight: "700", color: "#64748b", marginTop: 2 },
  userRole: { fontSize: 11, color: "#64748b", marginTop: 1 },
  searchButton: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#dbeafe",
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 8,
  },
  searchOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(15, 23, 42, 0.2)",
    justifyContent: "flex-start",
    alignItems: "center",
    paddingTop: 12,
    zIndex: 20,
  },
  searchSheet: {
    width: "92%",
    maxWidth: 420,
    backgroundColor: "#ffffff",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    shadowColor: "#0f172a",
    shadowOpacity: 0.1,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 5,
  },
  searchHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  searchTitle: {
    fontSize: 18,
    fontWeight: "800",
    color: "#1a1f6e",
  },
  searchClose: {
    color: "#1a1f6e",
    fontWeight: "700",
  },
  searchInputWrap: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#dbeafe",
    borderRadius: 12,
    backgroundColor: "#f8fafc",
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  searchInputIcon: { marginRight: 8 },
  searchInput: {
    flex: 1,
    color: "#0f172a",
    fontSize: 14,
    paddingVertical: 0,
  },
  searchClearButton: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  searchResults: {
    maxHeight: 260,
  },
  searchHistorySection: {
    marginBottom: 8,
  },
  searchHistoryHeader: {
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
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
  },
  searchHistoryText: {
    color: "#334155",
    fontSize: 14,
  },
  searchResultItem: {
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
  },
  searchResultTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: "#1e293b",
  },
  searchResultCategory: {
    fontSize: 12,
    color: "#64748b",
    marginTop: 2,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  searchResultDetail: {
    color: "#64748b",
    fontSize: 12,
    marginTop: 2,
  },
  searchEmpty: {
    color: "#64748b",
    paddingVertical: 12,
    textAlign: "center",
  },
  searchStatus: {
    color: "#64748b",
    fontSize: 13,
    paddingVertical: 12,
    textAlign: "center",
  },
  searchLoading: {
    marginVertical: 12,
  },
  searchError: {
    color: "#a32121",
    fontSize: 13,
    lineHeight: 18,
    paddingVertical: 8,
  },
  confirmationBackdrop: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
    backgroundColor: "rgba(0, 0, 0, 0.45)",
  },
  confirmationDialog: {
    width: "100%",
    maxWidth: 420,
    backgroundColor: "#ffffff",
    borderRadius: 12,
    padding: 24,
    shadowColor: "#0f172a",
    shadowOpacity: 0.28,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 12 },
    elevation: 10,
  },
  confirmationTitle: {
    fontSize: 18,
    fontWeight: "800",
    color: "#141827",
    textTransform: "uppercase",
    letterSpacing: 0.7,
  },
  confirmationDivider: {
    height: 1,
    backgroundColor: "#dde3eb",
    marginVertical: 16,
  },
  confirmationMessage: {
    color: "#141827",
    fontSize: 16,
    lineHeight: 24,
    textAlign: "center",
  },
  confirmationPasswordInput: {
    height: 48,
    marginTop: 20,
    borderWidth: 2,
    borderColor: "#9a8f8f",
    borderRadius: 12,
    paddingHorizontal: 16,
    color: "#141827",
    fontSize: 14,
    backgroundColor: "#ffffff",
  },
  confirmationActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12,
    marginTop: 24,
  },
  confirmationButton: {
    minHeight: 44,
    flexGrow: 1,
    flexBasis: 120,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    paddingHorizontal: 16,
  },
  confirmationPrimaryButton: {
    backgroundColor: "#070b45",
  },
  confirmationDangerButton: {
    backgroundColor: "#b50000",
  },
  confirmationSecondaryButton: {
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#c8ced8",
  },
  confirmationPrimaryText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "800",
  },
  confirmationSecondaryText: {
    color: "#141827",
    fontSize: 15,
    fontWeight: "700",
  },
  profileScroll: {
    flex: 1,
    backgroundColor: "#f1f5f9",
  },
  profileContent: {
    padding: 12,
    paddingBottom: 24,
  },
  profileTopCard: {
    backgroundColor: "#ffffff",
    borderRadius: 8,
    padding: 16,
    marginTop: 12,
    marginBottom: 12,
    shadowColor: "#0f172a",
    shadowOpacity: 0.04,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
  profileHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  profileIdentity: {
    flex: 1,
  },
  profileAvatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: "#1a1f6e",
    alignItems: "center",
    justifyContent: "center",
  },
  profileAvatarText: {
    fontSize: 22,
    fontWeight: "800",
    color: "#ffffff",
  },
  profileName: {
    fontSize: 22,
    fontWeight: "800",
    color: "#0f172a",
  },
  profileRole: {
    color: "#1a1f6e",
    fontSize: 13,
    fontWeight: "700",
    marginTop: 4,
  },
  profileInfoList: {
    marginTop: 14,
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
    paddingTop: 14,
  },
  profileInfoRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 6,
  },
  profileInfoLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: "#64748b",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  profileInfoValue: {
    fontSize: 14,
    fontWeight: "600",
    color: "#475569",
    maxWidth: "65%",
    textAlign: "right",
  },
  settingsCard: {
    backgroundColor: "#ffffff",
    borderRadius: 8,
    padding: 16,
    marginBottom: 12,
    shadowColor: "#0f172a",
    shadowOpacity: 0.04,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
  cardTitle: {
    fontSize: 17,
    fontWeight: "800",
    color: "#0f172a",
    marginBottom: 14,
  },
  formGrid: {
    flexDirection: "column",
    gap: 0,
    marginBottom: 0,
  },
  formFieldHalf: {
    width: "100%",
    marginBottom: 12,
  },
  fieldLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: "#64748b",
    letterSpacing: 0.8,
    marginBottom: 6,
    textTransform: "uppercase",
  },
  requiredMark: {
    color: "#dc2626",
    fontSize: 14,
    fontWeight: "800",
  },
  textInput: {
    backgroundColor: "#f8fafc",
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#ccd0d5",
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: "#0f172a",
    fontSize: 16,
  },
  profileSuccess: {
    color: "#15803d",
    fontSize: 14,
    fontWeight: "700",
    marginTop: 2,
  },
  profileError: {
    color: "#b91c1c",
    fontSize: 14,
    fontWeight: "700",
    marginTop: 2,
  },
  disabledButton: {
    opacity: 0.6,
  },
  actionRowRight: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 12,
    marginTop: 4,
  },
  cancelButton: {
    flex: 1,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
    borderRadius: 6,
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#dbeafe",
  },
  cancelButtonText: {
    color: "#1a1f6e",
    fontWeight: "700",
    fontSize: 15,
  },
  primaryButton: {
    flex: 1,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#1a1f6e",
    borderRadius: 6,
    paddingHorizontal: 12,
  },
  primaryButtonDark: {
    flex: 1,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#1a1f6e",
    borderRadius: 6,
    paddingHorizontal: 12,
  },
  primaryButtonText: {
    color: "#ffffff",
    fontWeight: "800",
    fontSize: 15,
  },
  logoutButton: {
    backgroundColor: "#d62828",
    minHeight: 48,
    borderRadius: 6,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: "center",
    marginBottom: 12,
    shadowColor: "#d62828",
    shadowOpacity: 0.18,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 6 },
    elevation: 3,
  },
  logoutButtonText: { color: "#ffffff", fontWeight: "800", fontSize: 15 },
  tabBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginHorizontal: 0,
    marginTop: 0,
    marginBottom: 0,
    backgroundColor: "#ffffff",
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
    paddingHorizontal: 6,
    paddingVertical: 4,
    shadowColor: "#0f172a",
    shadowOpacity: 0.06,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: -1 },
    elevation: 2,
  },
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
  tabButton: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 6,
    borderRadius: 9,
    marginHorizontal: 3,
    minHeight: 48,
  },
  tabButtonWide: {
    flex: 1.1,
  },
  tabButtonActive: {
    backgroundColor: "#1a1f6e",
    shadowColor: "#1a1f6e",
    shadowOpacity: 0.16,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  tabButtonText: { fontSize: 14, fontWeight: "700", color: "#64748b" },
  tabButtonTextActive: { color: "#ffffff" },
  tabIcon: {
    fontSize: 19,
    lineHeight: 19,
    color: "#475569",
  },
  tabIconActive: {
    color: "#ffffff",
  },
  notificationScreen: {
    flex: 1,
    backgroundColor: "#f8fafc",
    padding: 20,
    justifyContent: "center",
  },
  notificationTitle: {
    fontSize: 28,
    fontWeight: "800",
    color: "#1a1f6e",
    marginBottom: 8,
  },
  notificationText: {
    fontSize: 16,
    color: "#475569",
  },
});

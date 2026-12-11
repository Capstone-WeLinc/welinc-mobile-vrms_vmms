import { createContext, useContext, type ReactNode } from "react";
import { createBottomTabNavigator, type BottomTabBarProps } from "@react-navigation/bottom-tabs";
import { createNativeStackNavigator, type NativeStackScreenProps } from "@react-navigation/native-stack";

import { ErrorBoundary } from "../components/ErrorBoundary";
import type { ScreenKey } from "../vrms/logic/audiences";
import { FORM_ROUTES, FULL_SCREEN_ROUTES, repairsScreens } from "../vrms/screens";
import { WorkOrderDetailScreen } from "../screens/WorkOrderDetailScreen";
import type {
  DashboardStackParams,
  InboxStackParams,
  ProfileStackParams,
  RepairsStackParams,
  RootTabParams,
  WorkOrdersStackParams,
} from "./types";

// VRMS spec 0035 child 0002, AC-2: a tab navigator at the root with a native stack per tab.
// App.tsx keeps the state and draws each tab's content through this context, so the screens
// show what they showed before the navigator (PR 2a changes structure, not looks).

export type ShellRender = {
  /** The content of a shell tab's root screen (Repairs draws its own). */
  screen: (key: Exclude<ScreenKey, "repairs">) => ReactNode;
  /** Profile > Repair notifications (AC-33). */
  repairNotifications: (goBack: () => void) => ReactNode;
  /** Profile > VMMS notification channel settings. */
  vmmsNotificationSettings: (goBack: () => void) => ReactNode;
  /** Inbox > Fuel approvals, for VMMS's chief mechanic. */
  fuelApprovals: (goBack: () => void) => ReactNode;
  /** Profile > Personal details and Password and security (AC-33). */
  personalDetails: () => ReactNode;
  changePassword: () => ReactNode;
  deleteAccount: () => ReactNode;
};

const ShellContext = createContext<ShellRender | null>(null);
export const ShellRenderProvider = ShellContext.Provider;

function useShellRender(): ShellRender {
  const value = useContext(ShellContext);
  if (!value) throw new Error("Shell screens render inside ShellRenderProvider.");
  return value;
}

const Tab = createBottomTabNavigator<RootTabParams>();
const DashboardStack = createNativeStackNavigator<DashboardStackParams>();
const WorkOrdersStack = createNativeStackNavigator<WorkOrdersStackParams>();
const RepairsStack = createNativeStackNavigator<RepairsStackParams>();
const InboxStack = createNativeStackNavigator<InboxStackParams>();
const ProfileStack = createNativeStackNavigator<ProfileStackParams>();

/** Each screen fails on its own: the tab bar and the other tabs keep working. */
const screenLayout = ({ children, navigation }: { children: ReactNode; navigation: { getState: () => { index: number }; goBack: () => void } }) => (
  <ErrorBoundary onBack={navigation.getState().index > 0 ? () => navigation.goBack() : undefined}>{children}</ErrorBoundary>
);

const stackOptions = { headerShown: false, contentStyle: { backgroundColor: "#f1f5f9" } } as const;

function DashboardHome() {
  return <>{useShellRender().screen("dashboard")}</>;
}
function WorkOrdersHome() {
  return <>{useShellRender().screen("work-orders")}</>;
}

// The ticket and the screens it opens, registered by name (vrms/screens/index.ts)
const flowScreens = Object.entries(repairsScreens).filter(([name, component]) => name !== "MyTickets" && component) as [
  keyof RepairsStackParams,
  NonNullable<(typeof repairsScreens)[keyof RepairsStackParams]>,
][];
// Full screen forms (Return, Verify and close, Turn down a transfer, and the mechanic ones as they
// ship): no swipe back, so typed text only leaves through the form's own guard
const formRoutes = new Set<string>(FORM_ROUTES);
const formOptions = { gestureEnabled: false, headerShown: false } as const;
const flowOptions = (name: string) => (formRoutes.has(name) ? formOptions : undefined);
function InboxHome() {
  return <>{useShellRender().screen("notifications")}</>;
}
function ProfileHome() {
  return <>{useShellRender().screen("profile")}</>;
}
function RepairNotificationsRoute({ navigation }: NativeStackScreenProps<ProfileStackParams, "RepairNotifications">) {
  return <>{useShellRender().repairNotifications(() => navigation.goBack())}</>;
}
function VmmsNotificationSettingsRoute({ navigation }: NativeStackScreenProps<ProfileStackParams, "VmmsNotificationSettings">) {
  return <>{useShellRender().vmmsNotificationSettings(() => navigation.goBack())}</>;
}
function FuelApprovalsRoute({ navigation }: NativeStackScreenProps<InboxStackParams, "FuelApprovals">) {
  return <>{useShellRender().fuelApprovals(() => navigation.goBack())}</>;
}
function PersonalDetailsRoute() {
  return <>{useShellRender().personalDetails()}</>;
}
function ChangePasswordRoute() {
  return <>{useShellRender().changePassword()}</>;
}
function DeleteAccountRoute() {
  return <>{useShellRender().deleteAccount()}</>;
}

function DashboardTab() {
  return (
    <DashboardStack.Navigator screenOptions={stackOptions} screenLayout={screenLayout}>
      <DashboardStack.Screen name="DashboardHome" component={DashboardHome} />
      <DashboardStack.Screen name="WorkOrder" component={WorkOrderDetailScreen} />
      {flowScreens.map(([name, component]) => (
        <DashboardStack.Screen
          key={name}
          name={name as Exclude<keyof RepairsStackParams, "MyTickets">}
          component={component}
          options={flowOptions(name)}
        />
      ))}
    </DashboardStack.Navigator>
  );
}
function WorkOrdersTab() {
  return (
    <WorkOrdersStack.Navigator screenOptions={stackOptions} screenLayout={screenLayout}>
      <WorkOrdersStack.Screen name="WorkOrdersHome" component={WorkOrdersHome} />
      <WorkOrdersStack.Screen name="WorkOrder" component={WorkOrderDetailScreen} />
    </WorkOrdersStack.Navigator>
  );
}
function RepairsTab() {
  return (
    <RepairsStack.Navigator screenOptions={stackOptions} screenLayout={screenLayout}>
      {repairsScreens.MyTickets ? <RepairsStack.Screen name="MyTickets" component={repairsScreens.MyTickets} /> : null}
      {flowScreens.map(([name, component]) => (
        <RepairsStack.Screen key={name} name={name} component={component} options={flowOptions(name)} />
      ))}
    </RepairsStack.Navigator>
  );
}
function InboxTab() {
  return (
    <InboxStack.Navigator screenOptions={stackOptions} screenLayout={screenLayout}>
      <InboxStack.Screen name="InboxHome" component={InboxHome} />
      <InboxStack.Screen name="FuelApprovals" component={FuelApprovalsRoute} />
      <InboxStack.Screen name="WorkOrder" component={WorkOrderDetailScreen} />
      {flowScreens.map(([name, component]) => (
        <InboxStack.Screen
          key={name}
          name={name as Exclude<keyof RepairsStackParams, "MyTickets">}
          component={component}
          options={flowOptions(name)}
        />
      ))}
    </InboxStack.Navigator>
  );
}
function ProfileTab() {
  return (
    <ProfileStack.Navigator screenOptions={stackOptions} screenLayout={screenLayout}>
      <ProfileStack.Screen name="ProfileHome" component={ProfileHome} />
      <ProfileStack.Screen name="RepairNotifications" component={RepairNotificationsRoute} />
      <ProfileStack.Screen name="VmmsNotificationSettings" component={VmmsNotificationSettingsRoute} />
      <ProfileStack.Screen name="PersonalDetails" component={PersonalDetailsRoute} options={formOptions} />
      <ProfileStack.Screen name="ChangePassword" component={ChangePasswordRoute} options={formOptions} />
      <ProfileStack.Screen name="DeleteAccount" component={DeleteAccountRoute} options={formOptions} />
    </ProfileStack.Navigator>
  );
}

const TAB_COMPONENTS: Record<ScreenKey, () => ReactNode> = {
  dashboard: DashboardTab,
  "work-orders": WorkOrdersTab,
  repairs: RepairsTab,
  notifications: InboxTab,
  profile: ProfileTab,
};

type Props = {
  /** The tabs to show, in order (umbrella AC-2). */
  tabs: ScreenKey[];
  /** The home tab: the app opens on it and Android back on another tab's root returns to it. */
  home: ScreenKey;
  /** The bottom tab bar (AC-1). */
  tabBar: (props: BottomTabBarProps) => ReactNode;
};

export function RootTabs({ tabs, home, tabBar }: Props) {
  return (
    <Tab.Navigator
      initialRouteName={home}
      backBehavior="initialRoute"
      tabBar={tabBar}
      screenOptions={{ headerShown: false, tabBarPosition: "bottom", sceneStyle: { backgroundColor: "#f1f5f9" } }}
    >
      {tabs.map((key) => (
        <Tab.Screen key={key} name={key} component={TAB_COMPONENTS[key]} />
      ))}
    </Tab.Navigator>
  );
}

/** Every form is drawn full screen (no tab bar, no working on bar) and is in each ticket stack. */
export function formsAreFullScreen(): boolean {
  return FORM_ROUTES.every((name) => FULL_SCREEN_ROUTES.includes(name) && flowScreens.some(([flow]) => flow === name));
}

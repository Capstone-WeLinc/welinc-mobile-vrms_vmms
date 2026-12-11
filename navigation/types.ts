import type { NavigatorScreenParams } from "@react-navigation/native";

import type { ScreenKey } from "../vrms/logic/audiences";
import type { RepairsStackParamList } from "../vrms/navigation";
import type { WorkOrderRouteParams } from "../screens/workOrderDeps";

// VRMS spec 0035 child 0002, AC-2: one tab per ScreenKey, each a native stack. Repairs' screens
// and params come from vrms/navigation.ts; the ticket and the flows it opens are also in the
// Inbox and Dashboard stacks, so back returns where you came from.

export type RepairsStackParams = RepairsStackParamList;
/** Repairs' screens other than its home, pushed onto another tab's stack. */
export type TicketFlowParams = Omit<RepairsStackParamList, "MyTickets">;
/** The VMMS work order screen, in each stack that opens one (back returns where it came from). */
export type WorkOrderParams = { WorkOrder: WorkOrderRouteParams };
export type DashboardStackParams = { DashboardHome: undefined } & TicketFlowParams & WorkOrderParams;
export type WorkOrdersStackParams = { WorkOrdersHome: undefined } & WorkOrderParams;
export type InboxStackParams = { InboxHome: undefined; FuelApprovals: undefined } & TicketFlowParams & WorkOrderParams;
export type ProfileStackParams = { ProfileHome: undefined; RepairNotifications: undefined; VmmsNotificationSettings: undefined; PersonalDetails: undefined; ChangePassword: undefined; DeleteAccount: undefined };

export type RootTabParams = {
  dashboard: NavigatorScreenParams<DashboardStackParams> | undefined;
  "work-orders": NavigatorScreenParams<WorkOrdersStackParams> | undefined;
  repairs: NavigatorScreenParams<RepairsStackParams> | undefined;
  notifications: NavigatorScreenParams<InboxStackParams> | undefined;
  profile: NavigatorScreenParams<ProfileStackParams> | undefined;
};

// Compile time check: the tab names are exactly the ScreenKeys
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
export const tabNamesMatchScreenKeys: Same<keyof RootTabParams, ScreenKey> = true;

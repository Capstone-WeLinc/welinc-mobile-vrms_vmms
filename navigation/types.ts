import type { NavigatorScreenParams } from "@react-navigation/native";

import type { ScreenKey } from "../vrms/logic/audiences";

// VRMS spec 0035 child 0002, AC-2: one tab per ScreenKey, each a native stack.
// Repairs' own screens (MyTickets, Ticket, Review, …) come from vrms/navigation.ts once they
// exist; until then MyTickets mounts today's RepairsScreen and opens a ticket from its params.

/** Opens a ticket on the Repairs root; `nonce` makes a second open of the same ticket count. */
export type MyTicketsParams = { ticketId?: string; nonce?: number } | undefined;

export type RepairsStackParams = { MyTickets: MyTicketsParams };
export type DashboardStackParams = { DashboardHome: undefined };
export type WorkOrdersStackParams = { WorkOrdersHome: undefined };
export type InboxStackParams = { InboxHome: undefined };
export type ProfileStackParams = { ProfileHome: undefined };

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

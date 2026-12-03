import type { ComponentType } from 'react';

import type { RepairsStackParamList } from '../navigation';
import { MyTicketsScreen } from './MyTicketsScreen';
import { SearchScreen } from './SearchScreen';
import { TicketRoute } from './TicketRoute';

// VRMS spec 0035 child 0002, the shell contract: the shell registers each entry under its name
// in the Repairs stack (Ticket also in Inbox and Dashboard). Strangler: routes not redesigned
// yet open today's ticket screen, and each is replaced behind the same name.

type AnyScreen = ComponentType<any>;

export const repairsScreens: Partial<Record<keyof RepairsStackParamList, AnyScreen>> = {
  MyTickets: MyTicketsScreen,
  Search: SearchScreen,
  Ticket: TicketRoute,
  Review: TicketRoute,
};

export { WorkingOnBar } from '../components/WorkingOnBar';
export { useWorkingOn, markLastWorked } from '../hooks/useWorkingOn';
export { VrmsSessionProvider } from '../session';
export { FULL_SCREEN_ROUTES, type RepairsStackParamList, type BackLabel } from '../navigation';

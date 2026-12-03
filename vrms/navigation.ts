import type { NativeStackScreenProps } from '@react-navigation/native-stack';

// VRMS spec 0035 child 0002, the shell contract: the Repairs stack's screens and their params.
// The shell registers these by name (Ticket also in the Inbox and Dashboard stacks, so back
// returns where you came from) and wraps the navigator in VrmsSessionProvider. Push routing
// navigates to Repairs > Ticket with { ticketId }.

export type BackLabel = 'Repairs' | 'Inbox' | 'Dashboard';

export type RepairsStackParamList = {
  MyTickets: undefined;
  Ticket: { ticketId: string; from?: BackLabel };
  Review: { ticketId: string };
  SendFlow: { ticketId: string };
  EditSteps: { ticketId: string; issueId: string };
  Search: undefined;
  PhotoViewer: { ticketId: string; photoId: string };
};

export type RepairsScreenProps<Name extends keyof RepairsStackParamList> = NativeStackScreenProps<RepairsStackParamList, Name>;

/** Screens that cover the tab bar and the working on bar (AC-10, AC-13). */
export const FULL_SCREEN_ROUTES: (keyof RepairsStackParamList)[] = ['Ticket', 'Review', 'SendFlow', 'EditSteps', 'Search', 'PhotoViewer'];

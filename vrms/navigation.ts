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
  // Full screen forms: every place someone types (AC-5). Pushed over the ticket or the list.
  /** `remarks` starts the note, e.g. the issues the chief marked Not fixed (V2b). */
  ReturnForm: { ticketId: string; remarks?: string };
  VerifyCloseForm: { ticketId: string };
  RejectTransferForm: { requestId: string; plate: string; requesterName?: string; ticketId?: string };
  TransferForm: { ticketId: string };
  DueDateForm: { ticketId: string };
  SuggestFixForm: { ticketId: string; issueId: string };
  AiRatingForm: { diagnosisId: string; helpful?: boolean; rating?: number; comment?: string };
};

export type RepairsScreenProps<Name extends keyof RepairsStackParamList> = NativeStackScreenProps<RepairsStackParamList, Name>;

/**
 * The typing forms. The shell registers each in the Repairs, Inbox and Dashboard stacks (next to
 * Ticket and Review) with `gestureEnabled: false`, so a swipe can't drop typed text; Cancel and
 * the Android back button ask first.
 */
export const FORM_ROUTES = ['EditSteps', 'ReturnForm', 'VerifyCloseForm', 'RejectTransferForm', 'TransferForm', 'DueDateForm', 'SuggestFixForm', 'AiRatingForm'] as const satisfies readonly (keyof RepairsStackParamList)[];

/** Screens that cover the tab bar and the working on bar (AC-10, AC-13). */
export const FULL_SCREEN_ROUTES: (keyof RepairsStackParamList)[] = ['Ticket', 'Review', 'SendFlow', 'Search', ...FORM_ROUTES];

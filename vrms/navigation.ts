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
  /** The chief's All open list (the web's `view=open`), from Team; `late` opens on Late. */
  OpenTickets: { filter?: 'all' | 'late' } | undefined;
  // Full screen forms: every place someone types (AC-5). Pushed over the ticket or the list.
  /** `remarks` starts the note, e.g. the issues the chief marked Not fixed (V2b). */
  ReturnForm: { ticketId: string; remarks?: string };
  VerifyCloseForm: { ticketId: string };
  RejectTransferForm: { requestId: string; plate: string; requesterName?: string; ticketId?: string };
  TransferForm: { ticketId: string };
  DueDateForm: { ticketId: string };
  /** QA: the chief's costs and parts (the web's rules). */
  CostsForm: { ticketId: string };
  /** Spec 0049, AC-22: Put on hold and Change date. */
  HoldForm: { ticketId: string };
  HoldDateForm: { ticketId: string };
  /** Spec 0049, AC-23: Reject a hold, with its reason. */
  RejectHoldForm: { ticketId: string; holdId: string; plate: string };
  /** Spec 0029 (child 0003), AC-19: Decline a BMS expedite request, with its reason. */
  DeclineExpediteForm: { ticketId: string; requestId: string; jobOrderNumber: string; plate: string };
  /** Spec 0038, 0004 AC-45: Return the shop job's close, with what to fix. */
  ReturnShopJobForm: { ticketId: string; plate: string };
  SuggestFixForm: { ticketId: string; issueId: string };
  /** Spec 0044 AC-45: the Knowledge base; with an issue it opens on that issue's matches. */
  KnownFixes: { ticketId?: string; issueId?: string; q?: string } | undefined;
  KnownFix: { entryId: string; ticketId?: string; issueId?: string };
  /** AC-46: Flag, or Not followed when the reason needs words. */
  FixFlagForm: { entryId: string; kind: 'FLAG' | 'NOT_FOLLOWED'; ticketId?: string; issueId?: string };
};

export type RepairsScreenProps<Name extends keyof RepairsStackParamList> = NativeStackScreenProps<RepairsStackParamList, Name>;

/**
 * The typing forms. The shell registers each in the Repairs, Inbox and Dashboard stacks (next to
 * Ticket and Review) with `gestureEnabled: false`, so a swipe can't drop typed text; Cancel and
 * the Android back button ask first.
 */
export const FORM_ROUTES = ['EditSteps', 'ReturnForm', 'VerifyCloseForm', 'RejectTransferForm', 'TransferForm', 'DueDateForm', 'CostsForm', 'SuggestFixForm', 'FixFlagForm', 'HoldForm', 'HoldDateForm', 'RejectHoldForm', 'DeclineExpediteForm', 'ReturnShopJobForm'] as const satisfies readonly (keyof RepairsStackParamList)[];

/** Screens that cover the tab bar and the working on bar (AC-10, AC-13). */
export const FULL_SCREEN_ROUTES: (keyof RepairsStackParamList)[] = ['Ticket', 'Review', 'SendFlow', 'Search', 'OpenTickets', 'KnownFixes', 'KnownFix', ...FORM_ROUTES];

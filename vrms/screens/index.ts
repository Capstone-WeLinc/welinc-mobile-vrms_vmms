import type { ComponentType } from 'react';

import type { RepairsStackParamList } from '../navigation';
import { ChiefReviewRoute } from './ChiefReviewRoute';
import { CostsFormScreen } from './CostsForm';
import { DueDateFormScreen, RejectTransferFormScreen, ReturnFormScreen, VerifyCloseFormScreen } from './ChiefForms';
import { EditStepsScreen } from './EditStepsScreen';
import { DeclineExpediteFormScreen } from './ExpediteForms';
import { SuggestFixFormScreen, TransferFormScreen } from './MechanicForms';
import { FixFlagFormScreen } from './FixFlagForm';
import { HoldDateFormScreen, HoldFormScreen, RejectHoldFormScreen } from './HoldForms';
import { KnownFixesScreen } from './KnownFixesScreen';
import { KnownFixScreen } from './KnownFixScreen';
import { MechanicTicketRoute } from './MechanicTicketRoute';
import { MyTicketsScreen } from './MyTicketsScreen';
import { OpenTicketsScreen } from './OpenTicketsScreen';
import { SearchScreen } from './SearchScreen';
import { SendFlowScreen } from './SendFlowScreen';
import { ReturnShopJobFormScreen } from './ShopJobForms';

// VRMS spec 0035 child 0002, the shell contract: the shell registers each entry under its name
// in the Repairs stack (Ticket also in Inbox and Dashboard). Strangler: routes not redesigned
// yet open today's ticket screen, and each is replaced behind the same name.

type AnyScreen = ComponentType<any>;

export const repairsScreens: Partial<Record<keyof RepairsStackParamList, AnyScreen>> = {
  MyTickets: MyTicketsScreen,
  Search: SearchScreen,
  OpenTickets: OpenTicketsScreen,
  Ticket: MechanicTicketRoute,
  SendFlow: SendFlowScreen,
  EditSteps: EditStepsScreen,
  Review: ChiefReviewRoute,
  ReturnForm: ReturnFormScreen,
  VerifyCloseForm: VerifyCloseFormScreen,
  RejectTransferForm: RejectTransferFormScreen,
  TransferForm: TransferFormScreen,
  DueDateForm: DueDateFormScreen,
  CostsForm: CostsFormScreen,
  SuggestFixForm: SuggestFixFormScreen,
  KnownFixes: KnownFixesScreen,
  KnownFix: KnownFixScreen,
  FixFlagForm: FixFlagFormScreen,
  HoldForm: HoldFormScreen,
  HoldDateForm: HoldDateFormScreen,
  RejectHoldForm: RejectHoldFormScreen,
  DeclineExpediteForm: DeclineExpediteFormScreen,
  ReturnShopJobForm: ReturnShopJobFormScreen,
};

export { WorkingOnBar } from '../components/WorkingOnBar';
export { useWorkingOn, markLastWorked } from '../hooks/useWorkingOn';
export { VrmsSessionProvider } from '../session';
export { FORM_ROUTES, FULL_SCREEN_ROUTES, type RepairsStackParamList, type BackLabel } from '../navigation';
export { useVrmsInboxGrouped, vrmsNowTag } from '../hooks/useVrmsInboxGrouped';
export { vrmsEventName } from '../logic/inboxGroups';
export { useVrmsToday } from '../hooks/useVrmsToday';
export { clearVrmsPreferences, useVrmsPreferences } from '../hooks/useVrmsPreferences';
export { clearClockState } from '../sync/clockStore';
export { useRepairsSearch } from '../hooks/useRepairsSearch';

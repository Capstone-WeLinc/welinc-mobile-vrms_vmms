import type { RepairsScreenProps } from '../navigation';
import { RepairTicketScreen } from './RepairTicketScreen';

// VRMS spec 0035 child 0002, the chief's review (AC-26 to AC-28, AC-30): T2e in review mode. Return
// and Verify and close open their full screen forms (ChiefForms.tsx); both go straight to the
// server, never queued.

export function ChiefReviewRoute({ navigation, route }: RepairsScreenProps<'Review'>) {
  const ticketProps = { navigation, route: { ...route, params: { ticketId: route.params.ticketId, from: 'To check' } } } as unknown as RepairsScreenProps<'Ticket'>;
  const { ticketId } = route.params;

  return (
    <RepairTicketScreen
      {...ticketProps}
      extras={{
        review: true,
        onMove: (to) => {
          if (to === 'IN_PROGRESS') navigation.navigate('ReturnForm', { ticketId });
          else if (to === 'CLOSED') navigation.navigate('VerifyCloseForm', { ticketId });
          else return false;
          return true;
        },
      }}
    />
  );
}

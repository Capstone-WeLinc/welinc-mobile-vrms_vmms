import { sendHoldConfirm } from '../components/HoldDecision';
import { useMechanicExtras } from '../components/ticket/MechanicExtras';
import type { RepairsScreenProps } from '../navigation';
import { useVrmsSession } from '../session';
import { RepairTicketScreen } from './RepairTicketScreen';

// VRMS spec 0035 child 0002: the Ticket route, T2e plus the mechanic's transfer and suggest forms.

export function MechanicTicketRoute(props: RepairsScreenProps<'Ticket'>) {
  const { permissions } = useVrmsSession();
  const extras = useMechanicExtras(props.navigation, permissions);
  const { navigation, route } = props;
  const { ticketId } = route.params;
  return (
    <RepairTicketScreen
      {...props}
      extras={{
        ...extras,
        // Spec 0049, AC-23: an approver decides someone else's open hold from its card too
        holdActions: (ticket, hold, reload) =>
          hold.canConfirm && !hold.id.startsWith('queued:')
            ? {
                onConfirm: () => void sendHoldConfirm(ticket, hold.id, ticket.vehiclePlate).then(() => reload()),
                onReject: () => navigation.navigate('RejectHoldForm', { ticketId, holdId: hold.id, plate: ticket.vehiclePlate }),
              }
            : {},
        onMove: (to, ticket) => {
          // A chief can open the full ticket too: Return needs remarks and closing needs the odometer
          if (to === 'CLOSED') navigation.navigate('VerifyCloseForm', { ticketId });
          else if (to === 'IN_PROGRESS' && ticket.status === 'FOR_VERIFICATION') navigation.navigate('ReturnForm', { ticketId });
          else return false;
          return true;
        },
      }}
    />
  );
}

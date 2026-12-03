import { useMechanicExtras } from '../components/ticket/MechanicExtras';
import type { RepairsScreenProps } from '../navigation';
import { useVrmsSession } from '../session';
import { RepairTicketScreen } from './RepairTicketScreen';

// VRMS spec 0035 child 0002: the Ticket route, T2e plus the mechanic's transfer and suggest forms.

export function MechanicTicketRoute(props: RepairsScreenProps<'Ticket'>) {
  const { offline, permissions } = useVrmsSession();
  const extras = useMechanicExtras(props.navigation, offline, permissions);
  const { navigation, route } = props;
  const { ticketId } = route.params;
  return (
    <RepairTicketScreen
      {...props}
      extras={{
        ...extras,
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

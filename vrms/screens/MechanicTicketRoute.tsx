import { useMechanicExtras } from '../components/ticket/MechanicExtras';
import type { RepairsScreenProps } from '../navigation';
import { useVrmsSession } from '../session';
import { RepairTicketScreen } from './RepairTicketScreen';

// VRMS spec 0035 child 0002: the Ticket route, T2e plus the mechanic's transfer and suggest sheets.

export function MechanicTicketRoute(props: RepairsScreenProps<'Ticket'>) {
  const { userId, offline, permissions } = useVrmsSession();
  const { extras, sheets } = useMechanicExtras(userId, offline, permissions);
  return (
    <>
      <RepairTicketScreen {...props} extras={extras} />
      {sheets}
    </>
  );
}

import { useEffect } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { markLastWorked } from '../hooks/useWorkingOn';
import type { RepairsScreenProps } from '../navigation';
import { useVrmsSession } from '../session';
import { ui } from '../ui/tokens';
import { TicketScreen } from './TicketScreen';

// Strangler step: the Ticket and Review routes open today's ticket screen inside the new stack
// until the T2e ticket and the Q1 review replace it behind the same names.

export function TicketRoute({ navigation, route }: RepairsScreenProps<'Ticket'> | RepairsScreenProps<'Review'>) {
  const { userId, offline } = useVrmsSession();
  const insets = useSafeAreaInsets();
  const { ticketId } = route.params;
  const from = 'from' in route.params ? route.params.from : undefined;
  useEffect(() => {
    void markLastWorked(ticketId).catch(() => undefined);
  }, [ticketId]);
  return (
    <View style={{ flex: 1, paddingTop: insets.top, backgroundColor: ui.page }}>
      <TicketScreen userId={userId} ticketId={ticketId} offline={offline} backLabel={from ?? 'Repairs'} onBack={() => navigation.goBack()} />
    </View>
  );
}

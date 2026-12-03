import { ClipboardCheck } from 'lucide-react-native';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useTicketList } from '../hooks/useTicketList';
import type { RepairsScreenProps } from '../navigation';
import { useVrmsSession } from '../session';
import { Card, Divider, EmptyState, ErrorLine, Plate, Row, SectionHead, SkeletonRows } from '../ui/primitives';
import { type, ui } from '../ui/tokens';

// VRMS spec 0035 child 0002, Q1 (AC-25): the chief's To check list. Verify rows oldest first;
// the transfer cards, the thumbnail and the review land with task 6.

type Props = { onCount: (count: number) => void; navigation: RepairsScreenProps<'MyTickets'>['navigation'] };

export function ToCheckView({ onCount, navigation }: Props) {
  const { userId } = useVrmsSession();
  const signoff = useTicketList(userId, 'signoff');
  const rows = [...signoff.tickets].sort((a, b) => (a.statusChangedAt ?? a.updatedAt).localeCompare(b.statusChangedAt ?? b.updatedAt));

  useEffect(() => {
    onCount(signoff.total ?? rows.length);
  }, [onCount, rows.length, signoff.total]);

  if (signoff.loading && rows.length === 0) return <SkeletonRows />;
  if (signoff.error && rows.length === 0) return <ErrorLine message={signoff.error} onRetry={() => void signoff.refresh()} />;
  if (rows.length === 0) return <EmptyState icon={ClipboardCheck} title="Nothing to check" body="Jobs mechanics send for verification show here." />;
  return (
    <>
      <SectionHead title="Verify" count={rows.length} />
      <Card style={styles.inset}>
        {rows.map((ticket, index) => (
          <View key={ticket.id}>
            {index > 0 ? <Divider inset={16} /> : null}
            <Row label={`Check ${ticket.vehiclePlate}`} onPress={() => navigation.navigate('Review', { ticketId: ticket.id })}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Plate plate={ticket.vehiclePlate} />
                <Text style={styles.line} numberOfLines={1}>
                  {ticket.mechanics.map((mechanic) => mechanic.name).join(', ') || 'No mechanic'}
                </Text>
              </View>
              {ticket.statusChangedAt ? (
                <Text style={type.cap}>{new Date(ticket.statusChangedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</Text>
              ) : null}
            </Row>
          </View>
        ))}
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  inset: { marginHorizontal: 16 },
  line: { fontSize: 14, color: ui.body, marginTop: 2 },
});

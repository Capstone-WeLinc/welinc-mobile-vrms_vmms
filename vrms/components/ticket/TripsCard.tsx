import { ChevronDown, ChevronUp, Truck } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { vrmsApi } from '../../api/client';
import { tripCode, tripStatusLabel, tripsSummary, tripWhen, visibleTrips, type UpcomingTrips } from '../../logic/trips';
import { Card } from '../../ui/primitives';
import { ICON, TOUCH, type, ui } from '../../ui/tokens';

// Spec 0029 (child 0003), AC-16: when the truck is needed next, from BMS, read once per open and
// never cached. One line; a tap shows the next trips. Hidden offline and on a finished ticket.

export function TripsCard({ vehicleId, dueAt, offline }: { vehicleId: string | null; dueAt: string | null; offline: boolean }) {
  const [loaded, setLoaded] = useState<{ vehicleId: string; trips: UpcomingTrips } | null>(null);
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!vehicleId || offline) return;
    let cancelled = false;
    vrmsApi
      .get<UpcomingTrips>('/vrms/repairs/vehicle-schedule', { params: { vehicleId } })
      .then(({ data }) => !cancelled && setLoaded({ vehicleId, trips: data }))
      // Any failure reads as BMS unreachable, as the web
      .catch(() => !cancelled && setLoaded({ vehicleId, trips: { available: false } }));
    return () => {
      cancelled = true;
    };
  }, [vehicleId, offline, attempt]);

  const trips = vehicleId && loaded?.vehicleId === vehicleId ? loaded.trips : null;
  const summary = tripsSummary(trips, dueAt);
  if (!vehicleId || offline || !summary || !trips) return null;
  const items = trips.available ? trips.items : [];
  const { shown, more } = visibleTrips(items);
  const canOpen = items.length > 0;

  return (
    <Card style={styles.card}>
      <Pressable
        onPress={() => (canOpen ? setOpen((now) => !now) : !trips.available ? setAttempt((n) => n + 1) : undefined)}
        style={styles.head}
        accessibilityRole="button"
        accessibilityState={canOpen ? { expanded: open } : undefined}
        accessibilityHint={canOpen ? 'Shows the next trips from BMS' : !trips.available ? 'Try BMS again' : undefined}
      >
        <Truck size={ICON.md} color={summary.warn ? ui.lateFg : ui.navy} strokeWidth={ICON.stroke} />
        <Text style={[styles.title, summary.warn && { color: ui.lateFg }]}>{summary.text}</Text>
        {canOpen ? (open ? <ChevronUp size={ICON.md} color={ui.faint} strokeWidth={ICON.stroke} /> : <ChevronDown size={ICON.md} color={ui.faint} strokeWidth={ICON.stroke} />) : !trips.available ? <Text style={styles.retry}>Retry</Text> : null}
      </Pressable>
      {open
        ? shown.map((trip) => (
            <View key={trip.bookingNumber} style={styles.trip}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={type.body}>{tripWhen(trip)}</Text>
                <Text style={styles.code}>{tripCode(trip)}</Text>
              </View>
              <Text style={type.cap}>{tripStatusLabel(trip.status)}</Text>
            </View>
          ))
        : null}
      {open && more > 0 ? <Text style={type.cap}>And {more} more in the next 14 days.</Text> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { paddingHorizontal: 14, paddingVertical: 4 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: TOUCH },
  title: { flex: 1, fontSize: 14, fontWeight: '600', color: ui.ink },
  retry: { fontSize: 14, fontWeight: '600', color: ui.navy },
  trip: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: ui.hairline },
  code: { fontFamily: 'monospace', fontSize: 12, color: ui.muted, marginTop: 2 },
});

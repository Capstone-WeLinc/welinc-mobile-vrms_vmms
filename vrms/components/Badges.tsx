import { StyleSheet, Text, View } from 'react-native';

import { priorityLabel, statusGroup, statusLabel } from '../logic/moves';
import { MONO, colors, statusColors } from '../theme';

/** VRMS's one product signature: the truck's plate, no color (design.md, PlateChip). */
export function PlateChip({ plate }: { plate: string }) {
  return (
    <View style={styles.plate} accessibilityLabel={`Plate ${plate}`}>
      <Text style={styles.plateText}>{plate.toUpperCase()}</Text>
    </View>
  );
}

export function StatusPill({ status }: { status: string }) {
  const tone = statusColors[statusGroup(status)];
  return (
    <View style={[styles.pill, { backgroundColor: tone.bg }]}>
      <Text style={[styles.pillText, { color: tone.fg }]}>{statusLabel(status)}</Text>
    </View>
  );
}

export function PriorityBadge({ priority }: { priority: string }) {
  const tone =
    priority === 'CRITICAL'
      ? { bg: colors.destructive, fg: colors.destructiveForeground }
      : priority === 'HIGH'
        ? { bg: colors.highlightSoft, fg: colors.highlightForeground }
        : { bg: colors.secondary, fg: colors.mutedStrong };
  return (
    <View style={[styles.pill, { backgroundColor: tone.bg }]}>
      <Text style={[styles.pillText, { color: tone.fg }]}>{priorityLabel(priority)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  plate: {
    height: 24,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: colors.input,
    borderRadius: 4,
    backgroundColor: colors.card,
    justifyContent: 'center',
  },
  plateText: { fontFamily: MONO, fontWeight: '600', fontSize: 14, color: colors.foreground },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, alignSelf: 'flex-start' },
  pillText: { fontSize: 12, fontWeight: '600' },
});

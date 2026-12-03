import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { WorkingOn } from '../hooks/useWorkingOn';
import { Plate, StepRing } from '../ui/primitives';
import { TOUCH, ui } from '../ui/tokens';

// VRMS spec 0035 child 0002, AC-10 (K6): the dark bar above the tab bar on every tab while a
// ticket is In progress. The shell's tab bar renders it with `useWorkingOn(userId)` and hides
// it with the tab bar (the ticket screen and full screen flows have none). The right side keeps
// room for the time log row's later Start and Pause.

type Props = { working: WorkingOn | null; onContinue: (ticketId: string) => void };

export function WorkingOnBar({ working, onContinue }: Props) {
  if (!working) return null;
  return (
    <Pressable
      onPress={() => onContinue(working.ticketId)}
      accessibilityRole="button"
      accessibilityLabel={`Continue ${working.plate}, ${working.ticked} of ${working.total} steps${working.next ? `, next: ${working.next}` : ''}`}
      style={({ pressed }) => [styles.bar, pressed && { transform: [{ scale: 0.98 }] }]}
    >
      <StepRing ticked={working.ticked} total={working.total} dark />
      <View style={styles.middle}>
        <View style={styles.line}>
          <Plate plate={working.plate} inverse size={14} />
          {working.late ? <Text style={styles.late}>{working.late}</Text> : null}
        </View>
        {working.next ? (
          <Text style={styles.next} numberOfLines={1}>
            Next: {working.next}
          </Text>
        ) : null}
      </View>
      <View style={styles.continue}>
        <Text style={styles.continueText}>Continue</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: {
    marginHorizontal: 12,
    marginBottom: 8,
    backgroundColor: ui.navyDeep,
    borderRadius: 18,
    paddingVertical: 10,
    paddingLeft: 12,
    paddingRight: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    elevation: 8,
    shadowColor: ui.navyDeep,
    shadowOpacity: 0.28,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 8 },
  },
  middle: { flex: 1, minWidth: 0 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  late: { color: ui.lateOnDark, fontSize: 12, fontWeight: '700' },
  next: { color: 'rgba(255,255,255,0.8)', fontSize: 14, marginTop: 1 },
  continue: { minHeight: TOUCH - 8, paddingHorizontal: 14, borderRadius: 999, backgroundColor: ui.gold, justifyContent: 'center' },
  continueText: { color: ui.navyDeep, fontWeight: '700', fontSize: 14 },
});

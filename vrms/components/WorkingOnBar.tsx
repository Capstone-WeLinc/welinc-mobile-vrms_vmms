import { Pause, Play } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { WorkingOn } from '../hooks/useWorkingOn';
import { Plate, StepRing } from '../ui/primitives';
import { ICON, TOUCH, ui } from '../ui/tokens';

// VRMS spec 0035 child 0002, AC-10 (K6) & spec 0039, AC-9: the dark bar above the tab bar while
// a ticket is In progress or a clock runs. Tapping the bar opens the ticket; Pause and Start sit
// as sibling pressables on the right so tapping them never opens the ticket.

type Props = {
  working: WorkingOn | null;
  onContinue: (ticketId: string) => void;
  onStart?: () => void;
  onPause?: () => void;
};

export function WorkingOnBar({ working, onContinue, onStart, onPause }: Props) {
  if (!working) return null;
  const start = onStart ?? working.onStart;
  const pause = onPause ?? working.onPause;
  const hasClock = working.clock !== null;

  return (
    <View style={styles.bar}>
      <Pressable
        onPress={() => onContinue(working.ticketId)}
        accessibilityRole="button"
        accessibilityLabel={`Continue ${working.plate}, ${working.ticked} of ${working.total} steps${working.next ? `, next: ${working.next}` : ''}`}
        style={({ pressed }) => [styles.main, pressed && { opacity: 0.85 }]}
      >
        <StepRing ticked={working.ticked} total={working.total} dark />
        <View style={styles.middle}>
          <View style={styles.line}>
            <Plate plate={working.plate} inverse size={14} />
            {working.late ? (
              <Text style={styles.late} maxFontSizeMultiplier={1.3}>
                {working.late}
              </Text>
            ) : null}
          </View>
          {working.next ? (
            <Text style={styles.next} numberOfLines={1}>
              Next: {working.next}
            </Text>
          ) : null}
        </View>
        {!hasClock ? (
          <View style={styles.continue}>
            <Text style={styles.continueText} maxFontSizeMultiplier={1.3}>
              Continue
            </Text>
          </View>
        ) : null}
      </Pressable>

      {working.clock?.mode === 'running' ? (
        <View style={styles.clockRight}>
          <View style={styles.clockReadout}>
            <Text style={styles.clockTime} maxFontSizeMultiplier={1.2}>
              {working.clock.durationText}
            </Text>
            {working.clock.waiting ? (
              <Text style={styles.clockWaiting} maxFontSizeMultiplier={1.2}>
                Waiting
              </Text>
            ) : null}
          </View>
          <Pressable
            onPress={pause}
            accessibilityRole="button"
            accessibilityLabel={`Pause clock on ${working.plate}`}
            style={({ pressed }) => [styles.clockButton, styles.pauseButton, pressed && { transform: [{ scale: 0.96 }] }]}
          >
            <Pause size={ICON.md} color={ui.navyDeep} strokeWidth={ICON.stroke} />
            <Text style={styles.pauseText} maxFontSizeMultiplier={1.2}>
              Pause
            </Text>
          </Pressable>
        </View>
      ) : null}

      {working.clock?.mode === 'stopped' ? (
        <Pressable
          onPress={start}
          accessibilityRole="button"
          accessibilityLabel={`Start clock on ${working.plate}`}
          style={({ pressed }) => [styles.clockButton, styles.startButton, pressed && { transform: [{ scale: 0.96 }] }]}
        >
          <Play size={ICON.md} color={ui.navyDeep} strokeWidth={ICON.stroke} />
          <Text style={styles.startText} maxFontSizeMultiplier={1.2}>
            Start
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    marginHorizontal: 12,
    marginBottom: 8,
    backgroundColor: ui.navyDeep,
    borderRadius: 18,
    paddingVertical: 8,
    paddingLeft: 12,
    paddingRight: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    elevation: 8,
    shadowColor: ui.navyDeep,
    shadowOpacity: 0.28,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 8 },
  },
  main: {
    flex: 1,
    minWidth: 0,
    minHeight: TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  middle: { flex: 1, minWidth: 0 },
  line: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  late: { color: ui.lateOnDark, fontSize: 12, fontWeight: '700' },
  next: { color: 'rgba(255,255,255,0.8)', fontSize: 14, marginTop: 1 },
  continue: { minHeight: TOUCH - 8, paddingHorizontal: 14, borderRadius: 999, backgroundColor: ui.gold, justifyContent: 'center' },
  continueText: { color: ui.navyDeep, fontWeight: '700', fontSize: 14 },
  clockRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  clockReadout: { alignItems: 'flex-end' },
  clockTime: { color: '#ffffff', fontFamily: 'monospace', fontSize: 14, fontWeight: '700' },
  clockWaiting: { color: 'rgba(255,255,255,0.72)', fontSize: 11, fontWeight: '600' },
  clockButton: {
    minHeight: TOUCH,
    minWidth: TOUCH,
    paddingHorizontal: 14,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  pauseButton: { backgroundColor: ui.gold },
  pauseText: { color: ui.navyDeep, fontWeight: '700', fontSize: 14 },
  startButton: { backgroundColor: ui.gold },
  startText: { color: ui.navyDeep, fontWeight: '700', fontSize: 14 },
});

import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { calendarWeeks, dayOffset, dayPickable, dayText, dueAtOf, timeText, type DuePick } from '../logic/chiefActions';
import { ICON, TOUCH, type, ui } from './tokens';

// R10: any day and time for a new due date, JS only (no native picker, so it ships over the air).
// Two compact rows, Day and Time; a tap opens the one below it: a month calendar (today to 90
// days) or an hour grid with quarter hours. One open at a time.

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const MINUTES = [0, 15, 30, 45];

export function DayTimePicker({ pick, now, onPick }: { pick: DuePick; now: Date; onPick: (pick: DuePick) => void }) {
  const [open, setOpen] = useState<'day' | 'time' | null>(null);
  const at = dueAtOf(pick, now);
  const [shownMonth, setShownMonth] = useState(() => ({ year: at.getFullYear(), month: at.getMonth() }));
  const toggle = (which: 'day' | 'time') => {
    if (which === 'day' && open !== 'day') setShownMonth({ year: at.getFullYear(), month: at.getMonth() });
    setOpen(open === which ? null : which);
  };

  return (
    <View style={styles.box}>
      <FieldRow label="Day" value={dayText(pick.offset, now)} open={open === 'day'} onPress={() => toggle('day')} />
      {open === 'day' ? <MonthCalendar shown={shownMonth} onShow={setShownMonth} pickedOffset={pick.offset} now={now} onPickOffset={(offset) => onPick({ ...pick, offset })} /> : null}
      <View style={styles.divider} />
      <FieldRow label="Time" value={timeText(pick.minutes)} open={open === 'time'} onPress={() => toggle('time')} />
      {open === 'time' ? <TimeGrid minutes={pick.minutes} onPick={(minutes) => onPick({ ...pick, minutes })} /> : null}
    </View>
  );
}

function FieldRow({ label, value, open, onPress }: { label: string; value: string; open: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, pressed && { backgroundColor: ui.softPress }]} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${label}, ${value}`}>
      <Text style={[type.body, { flex: 1, minWidth: 0, fontWeight: '600' }]}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
      <ChevronDown size={ICON.md} color={ui.muted} strokeWidth={ICON.stroke} style={open ? { transform: [{ rotate: '180deg' }] } : undefined} />
    </Pressable>
  );
}

function MonthCalendar({
  shown,
  onShow,
  pickedOffset,
  now,
  onPickOffset,
}: {
  shown: { year: number; month: number };
  onShow: (next: { year: number; month: number }) => void;
  pickedOffset: number;
  now: Date;
  onPickOffset: (offset: number) => void;
}) {
  const { year, month } = shown;
  const title = new Date(year, month, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  const step = (by: 1 | -1) => {
    const next = new Date(year, month + by, 1);
    onShow({ year: next.getFullYear(), month: next.getMonth() });
  };
  // The arrows stop at the months that hold a pickable day
  const canBack = dayOffset(year, month, 0, now) >= 0;
  const canNext = dayPickable(dayOffset(year, month + 1, 1, now));

  return (
    <View style={styles.calendar}>
      <View style={styles.calendarHead}>
        <Pressable onPress={() => step(-1)} disabled={!canBack} style={styles.arrow} accessibilityRole="button" accessibilityLabel="Previous month">
          <ChevronLeft size={ICON.lg} color={canBack ? ui.navy : ui.faint} strokeWidth={ICON.stroke} />
        </Pressable>
        <Text style={styles.month}>{title}</Text>
        <Pressable onPress={() => step(1)} disabled={!canNext} style={styles.arrow} accessibilityRole="button" accessibilityLabel="Next month">
          <ChevronRight size={ICON.lg} color={canNext ? ui.navy : ui.faint} strokeWidth={ICON.stroke} />
        </Pressable>
      </View>
      <View style={styles.week}>
        {WEEKDAYS.map((day, index) => (
          <Text key={index} style={styles.weekday}>
            {day}
          </Text>
        ))}
      </View>
      {calendarWeeks(year, month).map((week, row) => (
        <View key={row} style={styles.week}>
          {week.map((day, column) => {
            if (day === null) return <View key={column} style={styles.cell} />;
            const offset = dayOffset(year, month, day, now);
            const allowed = dayPickable(offset);
            const on = offset === pickedOffset;
            return (
              <Pressable
                key={column}
                disabled={!allowed}
                onPress={() => onPickOffset(offset)}
                hitSlop={2}
                style={styles.cell}
                accessibilityRole="button"
                accessibilityState={{ selected: on, disabled: !allowed }}
                accessibilityLabel={new Date(year, month, day).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
              >
                <View style={[styles.dayDot, offset === 0 && styles.today, on && styles.dayOn]}>
                  <Text style={[styles.dayText, !allowed && { color: ui.faint }, on && { color: '#ffffff' }]} maxFontSizeMultiplier={1.3}>{day}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

function TimeGrid({ minutes, onPick }: { minutes: number; onPick: (minutes: number) => void }) {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return (
    <View style={styles.calendar}>
      <View style={styles.hours}>
        {HOURS.map((one) => {
          const on = one === hour;
          return (
            <Pressable key={one} onPress={() => onPick(one * 60 + minute)} hitSlop={2} style={[styles.chip, on && styles.chipOn]} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${one} hundred hours`}>
              <Text style={[styles.chipText, on && { color: '#ffffff' }]} maxFontSizeMultiplier={1.3}>{String(one).padStart(2, '0')}</Text>
            </Pressable>
          );
        })}
      </View>
      <View style={styles.minutes}>
        {MINUTES.map((one) => {
          const on = one === minute;
          return (
            <Pressable key={one} onPress={() => onPick(hour * 60 + one)} style={[styles.chip, styles.minute, on && styles.chipOn]} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${one} minutes`}>
              <Text style={[styles.chipText, on && { color: '#ffffff' }]} maxFontSizeMultiplier={1.3}>:{String(one).padStart(2, '0')}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: 14, backgroundColor: ui.card, borderWidth: 1.5, borderColor: ui.trackerIdle, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: TOUCH + 4, paddingHorizontal: 14 },
  value: { fontSize: 16, fontWeight: '700', color: ui.ink },
  divider: { height: 1, backgroundColor: ui.tabLine, marginHorizontal: 14 },
  calendar: { paddingHorizontal: 8, paddingBottom: 12, gap: 2 },
  calendarHead: { flexDirection: 'row', alignItems: 'center' },
  arrow: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
  month: { flex: 1, textAlign: 'center', fontSize: 15, fontWeight: '600', color: ui.ink },
  week: { flexDirection: 'row' },
  weekday: { flex: 1, textAlign: 'center', fontSize: 12, fontWeight: '600', color: ui.muted, paddingVertical: 4 },
  cell: { flex: 1, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
  dayDot: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  today: { borderWidth: 1.5, borderColor: ui.navy },
  dayOn: { backgroundColor: ui.navy, borderColor: ui.navy },
  dayText: { fontSize: 15, fontWeight: '600', color: ui.ink },
  hours: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 6, paddingTop: 4 },
  minutes: { flexDirection: 'row', gap: 6, paddingHorizontal: 6, paddingTop: 10 },
  chip: { width: '15%', flexGrow: 1, minHeight: TOUCH, borderRadius: 12, backgroundColor: ui.soft, alignItems: 'center', justifyContent: 'center' },
  minute: { width: undefined, flex: 1 },
  chipOn: { backgroundColor: ui.navy },
  chipText: { fontSize: 15, fontWeight: '600', color: ui.ink, fontVariant: ['tabular-nums'] },
});

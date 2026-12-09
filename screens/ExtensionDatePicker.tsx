import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react-native";
import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Sheet, type SheetHandle } from "../vrms/ui/Sheet";
import { TOUCH, radius, type, ui } from "../vrms/ui/tokens";
import { formatWorkOrderDate } from "../services/workOrderDates";
import { todayDateOnly } from "./scheduleExtensionDate";

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];

type Month = { year: number; month: number };

export function ExtensionDatePicker({
  selectedDate,
  minimumDate,
  onSelect,
}: {
  selectedDate: string;
  minimumDate: string;
  onSelect: (date: string) => void;
}) {
  const sheet = useRef<SheetHandle>(null);
  const [shownMonth, setShownMonth] = useState<Month>(() => monthOf(todayDateOnly()));
  const minMonth = monthOf(minimumDate);
  const daysInMonth = new Date(shownMonth.year, shownMonth.month + 1, 0).getDate();
  const firstWeekday = new Date(shownMonth.year, shownMonth.month, 1).getDay();
  const cellCount = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;
  const cells = Array.from({ length: cellCount }, (_, index) => {
    const day = index - firstWeekday + 1;
    return day >= 1 && day <= daysInMonth ? day : null;
  });
  const monthTitle = new Date(shownMonth.year, shownMonth.month, 1).toLocaleDateString(
    "en-US",
    { month: "long", year: "numeric" },
  );
  const canShowPreviousMonth =
    shownMonth.year > minMonth.year ||
    (shownMonth.year === minMonth.year && shownMonth.month > minMonth.month);

  const openPicker = () => {
    setShownMonth(monthOf(selectedDate && selectedDate >= minimumDate ? selectedDate : todayDateOnly()));
    sheet.current?.open();
  };
  const changeMonth = (amount: -1 | 1) => {
    const next = new Date(shownMonth.year, shownMonth.month + amount, 1);
    setShownMonth({ year: next.getFullYear(), month: next.getMonth() });
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={selectedDate ? `New due date, ${formatWorkOrderDate(selectedDate)}` : "Choose new due date"}
        onPress={openPicker}
        style={({ pressed }) => [styles.field, pressed && styles.pressed]}
      >
        <Text style={[styles.fieldValue, !selectedDate && styles.placeholder]}>
          {selectedDate ? formatWorkOrderDate(selectedDate) : "Choose a date"}
        </Text>
        <CalendarDays size={20} color={ui.navy} strokeWidth={2} />
      </Pressable>
      <Text style={styles.hint}>
        Past dates are unavailable. To submit, the new due date must be after the current due date.
      </Text>

      <Sheet ref={sheet} title="Choose new due date">
        <View style={styles.calendar}>
          <View style={styles.monthHeader}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Previous month"
              accessibilityState={{ disabled: !canShowPreviousMonth }}
              disabled={!canShowPreviousMonth}
              onPress={() => changeMonth(-1)}
              style={styles.monthButton}
            >
              <ChevronLeft size={21} color={canShowPreviousMonth ? ui.navy : ui.faint} />
            </Pressable>
            <Text style={styles.monthTitle}>{monthTitle}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Next month"
              onPress={() => changeMonth(1)}
              style={styles.monthButton}
            >
              <ChevronRight size={21} color={ui.navy} />
            </Pressable>
          </View>
          <View style={styles.week}>
            {WEEKDAYS.map((day, index) => (
              <Text key={`${day}-${index}`} style={styles.weekday}>{day}</Text>
            ))}
          </View>
          {Array.from({ length: cellCount / 7 }, (_, weekIndex) => (
            <View key={weekIndex} style={styles.week}>
              {cells.slice(weekIndex * 7, weekIndex * 7 + 7).map((day, dayIndex) => {
                if (day === null) return <View key={dayIndex} style={styles.dayCell} />;
                const date = dateOnly(shownMonth.year, shownMonth.month, day);
                const enabled = date >= minimumDate;
                const selected = date === selectedDate;
                return (
                  <Pressable
                    key={date}
                    accessibilityRole="button"
                    accessibilityLabel={new Date(shownMonth.year, shownMonth.month, day).toLocaleDateString(
                      "en-US",
                      { weekday: "long", month: "long", day: "numeric", year: "numeric" },
                    )}
                    accessibilityState={{ selected, disabled: !enabled }}
                    disabled={!enabled}
                    onPress={() => {
                      onSelect(date);
                      sheet.current?.close();
                    }}
                    style={styles.dayCell}
                  >
                    <View style={[styles.day, selected && styles.selectedDay]}>
                      <Text style={[styles.dayText, !enabled && styles.disabledDayText, selected && styles.selectedDayText]}>
                        {day}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
      </Sheet>
    </>
  );
}

function monthOf(value: string): Month {
  const [year, month] = value.split("-").map(Number);
  return { year, month: month - 1 };
}

function dateOnly(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const styles = StyleSheet.create({
  field: {
    minHeight: TOUCH,
    marginTop: 8,
    paddingHorizontal: 14,
    borderRadius: radius.field,
    borderWidth: 1,
    borderColor: ui.tabLine,
    backgroundColor: ui.card,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  pressed: { backgroundColor: ui.softPress },
  fieldValue: { ...type.body, color: ui.ink },
  placeholder: { color: ui.faint },
  hint: { fontSize: 13, lineHeight: 18, color: ui.muted, marginTop: 4 },
  calendar: { gap: 4, paddingBottom: 8 },
  monthHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  monthButton: { width: TOUCH, height: TOUCH, alignItems: "center", justifyContent: "center" },
  monthTitle: { fontSize: 16, fontWeight: "700", color: ui.ink },
  week: { flexDirection: "row" },
  weekday: { flex: 1, paddingVertical: 6, textAlign: "center", fontSize: 12, fontWeight: "600", color: ui.muted },
  dayCell: { flex: 1, height: TOUCH, alignItems: "center", justifyContent: "center" },
  day: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  dayText: { fontSize: 15, color: ui.ink, fontVariant: ["tabular-nums"] },
  disabledDayText: { color: ui.faint },
  selectedDay: { backgroundColor: ui.navy },
  selectedDayText: { color: "#ffffff", fontWeight: "700" },
});

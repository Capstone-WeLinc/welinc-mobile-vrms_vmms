import { ArrowLeftRight, ClipboardCheck, TriangleAlert, Undo2, Wrench, type LucideIcon } from "lucide-react-native";
import { StyleSheet, Text, View } from "react-native";

import { LoadError } from "../components/LoadError";
import { SystemTag } from "../components/SystemTag";
import { todayPill, type TodayRow, type VrmsTodaySource } from "../services/todayList";
import { Card, Divider, DueTag, IconWell, Plate, Row } from "../vrms/ui/primitives";
import { ui } from "../vrms/ui/tokens";

// VRMS spec 0035 child 0002, AC-35 (D3): one card with today's work across both systems, the
// chief's decisions first, then late, due today and in progress.

type Props = {
  rows: TodayRow[];
  plates: Record<string, string>;
  repairs?: { today: VrmsTodaySource; onOpenTicket: (ticketId: string) => void; onOpenToCheck: () => void };
  onOpenWorkOrder?: (scheduleId: string) => void;
};

type Line = {
  key: string;
  icon: LucideIcon;
  well: { bg: string; color: string };
  system: "VRMS" | "VMMS";
  /** A plate, or plain words on the chief's rows. */
  plate?: string;
  title?: string;
  text: string;
  sentBack?: boolean;
  pill?: ReturnType<typeof todayPill>;
  action?: string;
  onPress: () => void;
};

const NAVY = { bg: ui.navyTint, color: ui.navy };

function linesFor({ rows, plates, repairs, onOpenWorkOrder }: Props, now: Date): Line[] {
  const lines: Line[] = [];
  const chief = repairs?.today.chief;
  if (repairs && chief && chief.toCheck > 0) {
    lines.push({
      key: "check",
      icon: ClipboardCheck,
      well: NAVY,
      system: "VRMS",
      title: `${chief.toCheck} ${chief.toCheck === 1 ? "job" : "jobs"}`,
      text: "Waiting for your verification",
      action: "Check",
      onPress: repairs.onOpenToCheck,
    });
  }
  if (repairs && chief && chief.transfers > 0) {
    lines.push({
      key: "transfers",
      icon: ArrowLeftRight,
      well: NAVY,
      system: "VRMS",
      title: `${chief.transfers} ${chief.transfers === 1 ? "transfer" : "transfers"}`,
      text: "Waiting for your decision",
      action: "Decide",
      onPress: repairs.onOpenToCheck,
    });
  }
  if (repairs?.today.chiefError) {
    lines.push({
      key: "check-error",
      icon: TriangleAlert,
      well: { bg: ui.lateBg, color: ui.lateFg },
      system: "VRMS",
      text: "To check didn't load",
      action: "Retry",
      onPress: repairs.today.retry,
    });
  }
  for (const row of rows) {
    const pill = todayPill(row, now);
    if (row.system === "VRMS") {
      const { item } = row;
      lines.push({
        key: row.key,
        icon: item.sentBack ? Undo2 : Wrench,
        well: item.sentBack ? { bg: ui.backIcon, color: ui.soonFg } : NAVY,
        system: "VRMS",
        plate: item.plate,
        text: item.sentBack ? `Sent back: ${item.issue}` : item.issue,
        sentBack: item.sentBack,
        pill,
        onPress: () => repairs?.onOpenTicket(item.ticketId),
      });
    } else {
      const { schedule } = row;
      lines.push({
        key: row.key,
        icon: ClipboardCheck,
        well: { bg: "#e6f0ee", color: "#1f5f53" },
        system: "VMMS",
        plate: plates[schedule.id],
        text: schedule.title,
        pill,
        onPress: () => onOpenWorkOrder?.(schedule.id),
      });
    }
  }
  return lines;
}

export function TodaySection(props: Props) {
  const lines = linesFor(props, new Date());
  const { repairs } = props;
  return (
    <View>
      <Text accessibilityRole="header" style={styles.heading}>Today</Text>
      <Card>
        {lines.map((line, index) => (
          <View key={line.key}>
            {index > 0 ? <Divider /> : null}
            <Row
              label={[line.system === "VRMS" ? "Repair" : "Maintenance", line.plate ?? line.title, line.text, line.pill?.text ?? line.action].filter(Boolean).join(". ")}
              onPress={line.onPress}
              style={line.sentBack && styles.sentBack}
            >
              <IconWell icon={line.icon} bg={line.well.bg} color={line.well.color} />
              <View style={styles.flex}>
                <View style={styles.top}>
                  {line.plate ? <Plate plate={line.plate} /> : null}
                  {line.title ? <Text style={styles.title}>{line.title}</Text> : null}
                  <View style={styles.flex}>
                    <SystemTag system={line.system} />
                  </View>
                </View>
                <Text numberOfLines={1} style={[styles.text, line.sentBack && styles.sentBackText]}>{line.text}</Text>
              </View>
              {line.pill ? <DueTag pill={line.pill} /> : null}
              {line.action ? <Text style={styles.action}>{line.action}</Text> : null}
            </Row>
          </View>
        ))}
        {!lines.length ? <Text style={styles.empty}>Nothing late or due today.</Text> : null}
      </Card>
      {repairs?.today.error ? (
        <View style={styles.error}>
          <LoadError text="Couldn't load your repairs." onRetry={repairs.today.retry} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  heading: { fontSize: 17, fontWeight: "600", color: ui.ink, marginBottom: 10, marginLeft: 4 },
  sentBack: { backgroundColor: ui.backRow },
  top: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { fontSize: 15, fontWeight: "700", color: ui.ink },
  text: { fontSize: 14, color: ui.body, marginTop: 2 },
  sentBackText: { color: ui.soonFg },
  action: { fontSize: 14, fontWeight: "600", color: ui.navy },
  empty: { padding: 16, fontSize: 14, color: ui.muted },
  // The Dashboard already pads its sides
  error: { marginHorizontal: -16 },
});

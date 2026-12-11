import { CirclePause } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';

import { holdCardText } from '../../logic/hold';
import type { HoldDetail } from '../../types';
import { Button, Card } from '../../ui/primitives';
import { ICON, TOUCH, type, ui } from '../../ui/tokens';

// VRMS spec 0049, AC-22: a held ticket's card at the top: the reason, since when, the back date,
// the parts, "Waiting for the Chief to confirm" while undecided and the late label once past its
// date. Resume sits in the bottom bar, Change date in the "…" menu. An approver sees Confirm and
// Reject on someone else's undecided hold (AC-23's sheet holds the same two).

export function HoldCard({ hold, waiting, onConfirm, onReject, now = new Date() }: { hold: HoldDetail; waiting: boolean; onConfirm?: () => void; onReject?: () => void; now?: Date }) {
  const text = holdCardText(hold, now);
  return (
    <Card style={[styles.card, text.late ? styles.lateCard : null]}>
      <View style={styles.head}>
        <View style={[styles.icon, text.late ? { backgroundColor: ui.lateBg } : null]}>
          <CirclePause size={ICON.md} color={text.late ? ui.lateFg : ui.navy} strokeWidth={ICON.stroke} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={styles.title}>{text.title}</Text>
          <Text style={type.row}>{text.since}</Text>
          <Text style={[type.row, text.late ? styles.lateText : null]}>{text.back}</Text>
        </View>
        {text.late ? (
          <View style={styles.tag}>
            <Text style={styles.tagText}>{text.late}</Text>
          </View>
        ) : null}
      </View>
      {hold.parts.length > 0 ? (
        <View style={styles.parts}>
          {hold.parts.map((part) => (
            <Text key={part.id} style={type.row} numberOfLines={2}>
              {part.quantity} × {part.name}
              {part.supplier ? <Text style={type.cap}>{`  ${part.supplier}`}</Text> : null}
            </Text>
          ))}
        </View>
      ) : null}
      {hold.note ? (
        <Text style={type.row} numberOfLines={3}>
          “{hold.note}”
        </Text>
      ) : null}
      {waiting ? <Text style={type.cap}>Saved on this phone. It sends when you’re back.</Text> : text.pending ? <Text style={type.cap}>{hold.canConfirm ? `${hold.requestedByName} put it on hold. Confirm or reject it.` : text.pending}</Text> : null}
      {hold.canConfirm && onConfirm && onReject ? (
        <View style={styles.actions}>
          <Button label="Reject" tone="line" style={styles.action} onPress={onReject} />
          <Button label="Confirm" style={styles.action} onPress={onConfirm} />
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: 14, gap: 10 },
  lateCard: { borderWidth: 1, borderColor: ui.lateBg },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  icon: { width: 36, height: 36, borderRadius: 12, backgroundColor: ui.navyTint, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 15, fontWeight: '600', color: ui.ink },
  lateText: { color: ui.lateFg, fontWeight: '600' },
  tag: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: ui.lateBg },
  tagText: { fontSize: 12, fontWeight: '700', color: ui.lateFg },
  parts: { gap: 4, paddingLeft: 48 },
  actions: { flexDirection: 'row', gap: 8 },
  action: { flex: 1, minHeight: TOUCH },
});

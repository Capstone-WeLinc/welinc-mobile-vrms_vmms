import { Zap } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { failureParts } from '../../api/decisions';
import { acceptExpedite } from '../../api/integrations';
import { acceptExpediteBody, expediteFailure, expediteLine, expediteTitle, PRIORITIES, stepUpPriority, type Priority } from '../../logic/expedite';
import { ago } from '../../logic/format';
import { saveDetail } from '../../repositories/ticketCache';
import type { ExpediteRequest, TicketDetail } from '../../types';
import { haptic, showNeedsConnection, showToast } from '../../ui/feedback';
import { FormChips } from '../../ui/FormScreen';
import { Button, Card } from '../../ui/primitives';
import { Sheet, type SheetHandle } from '../../ui/Sheet';
import { ICON, TOUCH, type, ui } from '../../ui/tokens';

// Spec 0029 (child 0003), AC-18 and AC-19: BMS's waiting requests on the ticket. With
// `integration.respond`, Accept opens a tap only sheet (the new priority) and Decline the full
// screen reason form. Without it, the requests show with no buttons, as on the web.

export function ExpediteCard({
  ticket,
  userId,
  offline,
  canRespond,
  onDecline,
  onDone,
}: {
  ticket: Pick<TicketDetail, 'expediteRequests' | 'priority' | 'updatedAt' | 'vehiclePlate'>;
  userId: string;
  offline: boolean;
  canRespond: boolean;
  onDecline: (request: ExpediteRequest) => void;
  onDone: () => void;
}) {
  const requests = ticket.expediteRequests ?? [];
  const sheet = useRef<SheetHandle>(null);
  const [accepting, setAccepting] = useState<ExpediteRequest | null>(null);
  const [priority, setPriority] = useState<Priority>(() => stepUpPriority(ticket.priority));
  const [busy, setBusy] = useState(false);
  if (requests.length === 0) return null;

  const startAccept = (request: ExpediteRequest) => {
    if (offline) return showNeedsConnection();
    setAccepting(request);
    setPriority(stepUpPriority(ticket.priority));
    sheet.current?.open();
  };

  const accept = async () => {
    if (!accepting) return;
    if (offline) return showNeedsConnection();
    setBusy(true);
    try {
      const detail = await acceptExpedite(accepting.id, acceptExpediteBody(priority, ticket));
      await saveDetail(userId, detail).catch(() => undefined);
      haptic.success();
      showToast(`Accepted ${accepting.jobOrderNumber}`, { description: 'BMS is told.' });
      sheet.current?.close();
      onDone();
    } catch (error) {
      const parts = failureParts(error);
      const outcome = expediteFailure(parts.status, parts.code, parts.message, accepting.jobOrderNumber);
      haptic.warning();
      showToast(outcome.message, { kind: 'err' });
      if (outcome.kind === 'refresh') {
        sheet.current?.close();
        onDone();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <View style={styles.icon}>
          <Zap size={ICON.md} color={ui.navy} strokeWidth={ICON.stroke} />
        </View>
        <Text style={styles.title}>{expediteTitle(requests.length)}</Text>
      </View>
      {requests.map((request) => (
        <View key={request.id} style={styles.request}>
          <Text style={styles.jo}>{expediteLine(request)}</Text>
          <Text style={type.row}>{request.reason}</Text>
          <Text style={type.cap}>Received {ago(request.receivedAt)}</Text>
          {canRespond ? (
            <View style={styles.actions}>
              <Button label="Decline" tone="line" disabled={offline} style={styles.action} onPress={() => (offline ? showNeedsConnection() : onDecline(request))} />
              <Button label="Accept" disabled={offline} style={styles.action} onPress={() => startAccept(request)} />
            </View>
          ) : null}
        </View>
      ))}
      {canRespond && offline ? <Text style={type.cap}>Decisions need a connection</Text> : null}
      <Sheet ref={sheet} title={accepting ? `Speed up ${ticket.vehiclePlate}?` : undefined}>
        <Text style={type.cap}>BMS is told the new priority. The due date stays; use Move due date to change it.</Text>
        <FormChips label="Priority" options={[...PRIORITIES]} picked={priority} onPick={setPriority} />
        <Button label={`Accept ${accepting?.jobOrderNumber ?? 'request'}`} disabled={busy || offline} onPress={() => void accept()} />
      </Sheet>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: 14, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 36, height: 36, borderRadius: 12, backgroundColor: ui.navyTint, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, fontSize: 15, fontWeight: '600', color: ui.ink },
  request: { gap: 4, paddingTop: 10, borderTopWidth: 1, borderTopColor: ui.hairline },
  jo: { fontFamily: 'monospace', fontSize: 14, fontWeight: '600', color: ui.ink },
  actions: { flexDirection: 'row', gap: 8, marginTop: 6 },
  action: { flex: 1, minHeight: TOUCH },
});

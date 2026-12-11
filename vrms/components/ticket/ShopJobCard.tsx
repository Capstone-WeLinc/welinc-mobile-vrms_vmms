import { Store } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { ConfirmSheet } from '../../../components/ConfirmSheet';
import { failureParts } from '../../api/decisions';
import { approveShopJob } from '../../api/outsource';
import { formatDay, formatPeso } from '../../logic/format';
import { APPROVAL_RULE_TEXT, overAuthorizedText, shopDaysText, shopDecisionFailure, shopDecisions } from '../../logic/outsource';
import { saveDetail } from '../../repositories/ticketCache';
import type { TicketDetail } from '../../types';
import { haptic, showNeedsConnection, showToast } from '../../ui/feedback';
import { Button, Card } from '../../ui/primitives';
import { type SheetHandle } from '../../ui/Sheet';
import { ICON, TOUCH, type, ui } from '../../ui/tokens';

// Spec 0038, 0004 AC-42 to AC-45: the outside shop job waiting for its cost to be approved.
// Approve asks first (nothing to type); Return opens the full screen reason form. Online only.

export function ShopJobCard({
  ticket,
  userId,
  offline,
  onReturn,
  onDone,
}: {
  ticket: Pick<TicketDetail, 'id' | 'outsourceJob' | 'updatedAt' | 'vehiclePlate'>;
  userId: string;
  offline: boolean;
  onReturn: () => void;
  onDone: () => void;
}) {
  const confirm = useRef<SheetHandle>(null);
  const [busy, setBusy] = useState(false);
  const job = ticket.outsourceJob;
  if (!job || job.state !== 'AWAITING_APPROVAL') return null;
  const can = shopDecisions(job, userId);
  const over = overAuthorizedText(job.finalCost, job.authorizedAmount);
  const days = shopDaysText(job);

  const approve = async () => {
    if (offline) return showNeedsConnection();
    setBusy(true);
    try {
      const { ticket: detail } = await approveShopJob(ticket.id, ticket.updatedAt);
      await saveDetail(userId, detail).catch(() => undefined);
      haptic.success();
      showToast('Shop cost approved', { description: `${ticket.vehiclePlate} is closed.` });
      confirm.current?.close();
      onDone();
    } catch (error) {
      const parts = failureParts(error);
      const outcome = shopDecisionFailure(parts.status, parts.code, parts.message);
      haptic.warning();
      showToast(outcome.message, { kind: 'err' });
      confirm.current?.close();
      if (outcome.kind === 'refresh') onDone();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <View style={styles.icon}>
          <Store size={ICON.md} color={ui.navy} strokeWidth={ICON.stroke} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={styles.title}>Shop cost waits for approval</Text>
          <Text style={type.row}>
            {job.shopName}, <Text style={styles.mono}>{job.jobOrderNumber}</Text>
          </Text>
        </View>
      </View>
      {job.moneyVisible && job.finalCost != null ? (
        <View style={styles.money}>
          <Text style={styles.cost}>{formatPeso(job.finalCost)}</Text>
          {job.authorizedAmount != null ? <Text style={type.cap}>Authorized {formatPeso(job.authorizedAmount)}</Text> : null}
          {over ? <Text style={[type.row, over.includes('over') ? styles.over : null]}>{over}</Text> : null}
        </View>
      ) : null}
      {job.approvalRule ? <Text style={type.row}>{APPROVAL_RULE_TEXT[job.approvalRule]}</Text> : null}
      {days ? <Text style={type.cap}>{days}</Text> : null}
      {job.returnedAt ? <Text style={type.cap}>Back on {formatDay(job.returnedAt, true)}{job.closedByName ? `, closed by ${job.closedByName}` : ''}</Text> : null}
      {job.inspectionNote ? <Text style={type.row} numberOfLines={3}>“{job.inspectionNote}”</Text> : null}
      {can.closedByMe ? (
        <Text style={type.cap}>{job.noOtherApprover ? 'No one else can approve this yet. Ask an Admin.' : 'You closed this job, so someone else approves it.'}</Text>
      ) : null}
      {can.approve || can.ret ? (
        <View style={styles.actions}>
          {can.ret ? <Button label="Return" tone="line" disabled={offline} style={styles.action} onPress={() => (offline ? showNeedsConnection() : onReturn())} /> : null}
          {can.approve ? <Button label="Approve" disabled={offline} style={styles.action} onPress={() => (offline ? showNeedsConnection() : confirm.current?.open())} /> : null}
        </View>
      ) : null}
      {(can.approve || can.ret) && offline ? <Text style={type.cap}>Decisions need a connection</Text> : null}
      <ConfirmSheet
        ref={confirm}
        icon={Store}
        title={`Approve the ${job.shopName} cost?`}
        body="The ticket closes and the shop cost joins its total. You are recorded as the approver."
        confirmLabel="Approve cost"
        busy={busy}
        onConfirm={() => void approve()}
        onCancel={() => confirm.current?.close()}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: 14, gap: 8 },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  icon: { width: 36, height: 36, borderRadius: 12, backgroundColor: ui.navyTint, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 15, fontWeight: '600', color: ui.ink },
  mono: { fontFamily: 'monospace' },
  money: { gap: 2, paddingLeft: 48 },
  cost: { fontFamily: 'monospace', fontSize: 18, fontWeight: '700', color: ui.ink },
  over: { color: ui.lateFg },
  actions: { flexDirection: 'row', gap: 8, marginTop: 4 },
  action: { flex: 1, minHeight: TOUCH },
});

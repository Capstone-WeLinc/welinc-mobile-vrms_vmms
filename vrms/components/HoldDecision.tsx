import { Check, ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { vrmsApi } from '../api/client';
import { failureParts } from '../api/decisions';
import { confirmHold } from '../api/holds';
import { ago } from '../logic/format';
import { dayTime, detailHold, holdDecisionFailure, holdToDecideOf, lateLabel, type HoldToDecideItem } from '../logic/hold';
import { issueText } from '../logic/issueText';
import type { TicketDetail } from '../types';
import { haptic, showToast } from '../ui/feedback';
import { Button, Plate, SkeletonRows } from '../ui/primitives';
import { Sheet, type SheetHandle } from '../ui/Sheet';
import { ICON, TOUCH, type, ui } from '../ui/tokens';

// VRMS spec 0049, AC-23: the chief's sheet for one undecided hold, open or ended, from To check.
// It reads the ticket when it opens (the hold id, the parts and a fresh updatedAt), then Confirm
// goes straight to the server; Reject opens its reason form. Decisions need a connection.

export type HoldDeciding = { item: HoldToDecideItem; detail: TicketDetail | null };

/** Confirms a hold; true when it went through. Says why it didn't. */
export async function sendHoldConfirm(ticket: TicketDetail, holdId: string, plate: string): Promise<{ ok: boolean; refresh: boolean }> {
  try {
    await confirmHold(ticket.id, holdId, ticket.updatedAt);
    haptic.success();
    showToast('Hold confirmed', { description: `${plate} stays on hold` });
    return { ok: true, refresh: true };
  } catch (error) {
    const parts = failureParts(error);
    const outcome = holdDecisionFailure(parts.status, parts.code, parts.message);
    haptic.warning();
    showToast(outcome.message, { kind: 'err' });
    return { ok: false, refresh: outcome.kind === 'refresh' };
  }
}

export async function readDeciding(item: HoldToDecideItem): Promise<TicketDetail> {
  const { data } = await vrmsApi.get<TicketDetail>(`/vrms/repairs/${item.ticketId}`);
  return data;
}

export function HoldDecideSheet({
  sheetRef,
  deciding,
  offline,
  onDecided,
  onReject,
  onOpenTicket,
}: {
  sheetRef: React.RefObject<SheetHandle | null>;
  deciding: HoldDeciding | null;
  offline: boolean;
  /** After a confirm, or a refusal that means the list is stale. */
  onDecided: () => void;
  onReject: (ticketId: string, holdId: string, plate: string) => void;
  onOpenTicket: (ticketId: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const item = deciding?.item ?? null;
  const detail = deciding?.detail ?? null;
  const target = detail ? holdToDecideOf(detail) : null;
  const holdId = target?.id ?? item?.holdId ?? null;
  const open = detail ? detailHold(detail) : null;
  const parts = open?.parts ?? item?.parts ?? [];
  const requester = target?.requestedByName ?? item?.requestedByName ?? 'The mechanic';
  const now = new Date();

  return (
    <Sheet
      ref={sheetRef}
      snap="70%"
      footer={
        item ? (
          <View style={{ gap: 8 }}>
            {offline ? <Text style={type.cap}>Decisions need a connection</Text> : null}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button label="Reject" tone="line" style={{ minWidth: 104, minHeight: TOUCH }} disabled={busy || offline || !detail || !holdId} onPress={() => onReject(item.ticketId, holdId!, item.plate)} />
              <Button
                label="Confirm"
                icon={Check}
                style={{ flex: 1, minHeight: TOUCH }}
                disabled={busy || offline || !detail || !holdId}
                onPress={() => {
                  if (!detail || !holdId) return;
                  setBusy(true);
                  void sendHoldConfirm(detail, holdId, item.plate)
                    .then((result) => {
                      if (result.refresh) onDecided();
                    })
                    .finally(() => setBusy(false));
                }}
              />
            </View>
          </View>
        ) : null
      }
    >
      {item ? (
        <>
          <View style={styles.top}>
            <Plate plate={item.plate} size={20} />
            <Text style={[type.cap, { marginLeft: 'auto' }]}>{ago(item.startedAt)}</Text>
          </View>
          <View style={styles.jobLine}>
            <Text style={[type.body, { flex: 1, minWidth: 0, color: ui.body }]} numberOfLines={2}>
              {issueText(detail?.issueDescription ?? ' ')}
            </Text>
            <Pressable onPress={() => onOpenTicket(item.ticketId)} hitSlop={8} style={styles.openLink} accessibilityRole="link" accessibilityLabel={`Open ticket ${item.plate}`}>
              <Text style={styles.openText}>Open ticket</Text>
              <ChevronRight size={ICON.md} color={ui.navy} strokeWidth={ICON.stroke} />
            </Pressable>
          </View>
          <View style={styles.block}>
            <Text style={styles.title}>{item.reasonName}</Text>
            <Text style={type.row}>
              {requester} put it on hold {dayTime(item.startedAt, now)}
            </Text>
            {item.endedAt ? <Text style={type.row}>Work went on {dayTime(item.endedAt, now)}, before anyone decided</Text> : null}
            {item.expectedAt && !item.endedAt ? (
              <Text style={[type.row, item.late ? styles.late : null]}>
                {item.late ? `${lateLabel(item.reasonCode ?? open?.reasonCode)}, expected ${dayTime(item.expectedAt, now)}` : `Back ${dayTime(item.expectedAt, now)}`}
              </Text>
            ) : null}
          </View>
          {!detail ? <SkeletonRows count={2} /> : null}
          {parts.length > 0 ? (
            <View style={styles.block}>
              <Text style={styles.label}>Parts</Text>
              {parts.map((part) => (
                <Text key={part.id} style={type.row}>
                  {part.quantity} × {part.name}
                  {part.supplier ? <Text style={type.cap}>{`  ${part.supplier}`}</Text> : null}
                </Text>
              ))}
            </View>
          ) : null}
          {open?.note ? <Text style={type.row}>“{open.note}”</Text> : null}
          {detail && !holdId ? <Text style={type.cap}>Someone already decided this hold.</Text> : null}
        </>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  jobLine: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  openLink: { flexDirection: 'row', alignItems: 'center', minHeight: TOUCH },
  openText: { fontSize: 14, fontWeight: '600', color: ui.navy },
  block: { gap: 4, marginTop: 12 },
  title: { fontSize: 15, fontWeight: '600', color: ui.ink },
  label: { fontSize: 14, fontWeight: '600', color: ui.ink },
  late: { color: ui.lateFg, fontWeight: '600' },
});

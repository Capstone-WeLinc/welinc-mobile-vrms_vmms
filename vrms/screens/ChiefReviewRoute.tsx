import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { vrmsApi } from '../api/client';
import { failureParts } from '../api/decisions';
import { closeFieldOf, decisionFailure } from '../logic/decisions';
import { closeBody, closeErrors, closeShape, distanceLine, remarksError, returnBody, type CloseErrors, type CloseForm } from '../logic/forms';
import type { RepairsScreenProps } from '../navigation';
import { saveDetail } from '../repositories/ticketCache';
import { useVrmsSession } from '../session';
import type { TicketDetail } from '../types';
import { haptic, showToast } from '../ui/feedback';
import { Button } from '../ui/primitives';
import { Sheet, SheetInput, type SheetHandle } from '../ui/Sheet';
import { TOUCH, type, ui } from '../ui/tokens';
import { RepairTicketScreen } from './RepairTicketScreen';

// VRMS spec 0035 child 0002, the chief's review (AC-26 to AC-28, AC-30): T2e in review mode with
// Return and Verify and close (V1). Both are sent straight to the server, never queued.

const EMPTY_CLOSE: CloseForm = { outcome: 'REPAIRED', beyondRepairReason: '', estimatedRepairCost: '', closingOdometer: '', partsCost: '', laborCost: '' };

async function sendMove(ticketId: string, body: Record<string, unknown>): Promise<TicketDetail> {
  const { data } = await vrmsApi.patch<TicketDetail>(`/vrms/repairs/${ticketId}/status`, body);
  return data;
}

export function ChiefReviewRoute({ navigation, route }: RepairsScreenProps<'Review'>) {
  const { userId } = useVrmsSession();
  const returnSheet = useRef<SheetHandle>(null);
  const closeSheet = useRef<SheetHandle>(null);
  const ticketProps = { navigation, route: { ...route, params: { ticketId: route.params.ticketId, from: 'To check' } } } as unknown as RepairsScreenProps<'Ticket'>;

  const done = async (detail: TicketDetail, message: string) => {
    await saveDetail(userId, detail).catch(() => undefined);
    haptic.success();
    showToast(message);
    navigation.goBack();
  };

  return (
    <RepairTicketScreen
      {...ticketProps}
      extras={{
        review: true,
        onMove: (to) => {
          if (to === 'IN_PROGRESS') returnSheet.current?.open();
          else if (to === 'CLOSED') closeSheet.current?.open();
          else return false;
          return true;
        },
        renderSheets: (ticket, reload) => (
          <>
            <ReturnSheet sheetRef={returnSheet} ticket={ticket} reload={reload} onDone={(detail) => done(detail, `${ticket.vehiclePlate} returned to the mechanic`)} />
            <CloseSheet sheetRef={closeSheet} ticket={ticket} reload={reload} onDone={(detail) => done(detail, `${ticket.vehiclePlate} verified and closed`)} />
          </>
        ),
      }}
    />
  );
}

type SheetProps = {
  sheetRef: React.RefObject<SheetHandle | null>;
  ticket: TicketDetail;
  reload: () => Promise<void>;
  onDone: (detail: TicketDetail) => Promise<void>;
};

function ReturnSheet({ sheetRef, ticket, reload, onDone }: SheetProps) {
  const [remarks, setRemarks] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const error = remarksError(remarks);

  const send = async () => {
    setTried(true);
    if (error) return haptic.warning();
    setBusy(true);
    setFailure(null);
    try {
      const detail = await sendMove(ticket.id, returnBody(remarks, ticket.updatedAt));
      sheetRef.current?.close();
      await onDone(detail);
    } catch (caught) {
      const parts = failureParts(caught);
      const outcome = decisionFailure(parts.status, parts.code, parts.message);
      haptic.warning();
      setFailure(outcome.message);
      if (outcome.kind === 'refresh') void reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      ref={sheetRef}
      title={`Return ${ticket.vehiclePlate}`}
      onOpened={() => {
        setTried(false);
        setFailure(null);
      }}
    >
      <Text style={type.cap}>The mechanic sees your remarks on the ticket and fixes it.</Text>
      <SheetInput value={remarks} onChangeText={(text) => setRemarks(text.slice(0, 500))} multiline placeholder="What needs another look" style={styles.input} accessibilityLabel="Remarks" />
      {tried && error ? <Text style={styles.error}>{error}</Text> : null}
      {failure ? <Text style={styles.error}>{failure}</Text> : null}
      <Button label="Return" tone="navy" disabled={busy} onPress={() => void send()} />
    </Sheet>
  );
}

function CloseSheet({ sheetRef, ticket, reload, onDone }: SheetProps) {
  const [form, setForm] = useState<CloseForm>(EMPTY_CLOSE);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverErrors, setServerErrors] = useState<CloseErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const shape = closeShape(ticket);
  const opening = ticket.odometerReading ?? 0;
  const errors = { ...closeErrors(form, shape, opening), ...serverErrors };
  const shown = tried ? errors : serverErrors;
  const set = (change: Partial<CloseForm>) => {
    setServerErrors({});
    setForm((current) => ({ ...current, ...change }));
  };
  const total = (Number(form.partsCost.replace(/,/g, '')) || 0) + (Number(form.laborCost.replace(/,/g, '')) || 0);

  const send = async () => {
    setTried(true);
    setFailure(null);
    if (Object.keys(closeErrors(form, shape, opening)).length > 0) return haptic.warning();
    setBusy(true);
    try {
      const detail = await sendMove(ticket.id, closeBody(form, shape, ticket.updatedAt));
      sheetRef.current?.close();
      await onDone(detail);
    } catch (caught) {
      const parts = failureParts(caught);
      haptic.warning();
      const field = closeFieldOf(parts.code);
      if (field) {
        setServerErrors({ [field]: parts.message ?? 'Check this reading' });
        return;
      }
      const outcome = decisionFailure(parts.status, parts.code, parts.message);
      setFailure(outcome.message);
      if (outcome.kind === 'refresh') void reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      ref={sheetRef}
      snap="90%"
      title={`Verify and close ${ticket.vehiclePlate}`}
      onOpened={() => {
        setForm({
          ...EMPTY_CLOSE,
          partsCost: ticket.partsCost != null ? String(ticket.partsCost) : '',
          laborCost: ticket.laborCost != null ? String(ticket.laborCost) : '',
        });
        setTried(false);
        setServerErrors({});
        setFailure(null);
      }}
    >
      {shape.showsOutcome ? (
        <>
          <Text style={styles.label}>HOW DID IT END?</Text>
          <View style={styles.segment}>
            {(['REPAIRED', 'BEYOND_REPAIR'] as const).map((outcome) => (
              <Pressable key={outcome} onPress={() => set({ outcome })} style={[styles.segmentButton, form.outcome === outcome && styles.segmentOn]} accessibilityRole="radio" accessibilityState={{ selected: form.outcome === outcome }}>
                <Text style={[styles.segmentText, form.outcome === outcome && { color: ui.ink }]}>{outcome === 'REPAIRED' ? 'Repaired' : 'Can’t be repaired'}</Text>
              </Pressable>
            ))}
          </View>
          {form.outcome === 'BEYOND_REPAIR' ? (
            <>
              <SheetInput value={form.beyondRepairReason} onChangeText={(text) => set({ beyondRepairReason: text.slice(0, 500) })} multiline placeholder="Why it can’t be repaired" style={styles.input} accessibilityLabel="Why it can't be repaired" />
              {shown.beyondRepairReason ? <Text style={styles.error}>{shown.beyondRepairReason}</Text> : null}
              <Field label="Fixing it would cost (optional)" value={form.estimatedRepairCost} onChange={(text) => set({ estimatedRepairCost: text })} error={shown.estimatedRepairCost} prefix="₱" decimal />
            </>
          ) : null}
        </>
      ) : null}
      <Field label="Closing odometer" value={form.closingOdometer} onChange={(text) => set({ closingOdometer: text })} error={shown.closingOdometer} suffix="km" />
      <Text style={type.cap}>{distanceLine(form.closingOdometer, opening) ?? `It came in at ${opening.toLocaleString('en-US')} km`}</Text>
      {shape.costs === 'edit' ? (
        <>
          <Field label="Parts" value={form.partsCost} onChange={(text) => set({ partsCost: text })} error={shown.partsCost} prefix="₱" decimal />
          <Field label="Labour" value={form.laborCost} onChange={(text) => set({ laborCost: text })} error={shown.laborCost} prefix="₱" decimal />
          <Text style={[type.body, { fontWeight: '600' }]}>Total ₱{total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</Text>
        </>
      ) : null}
      {shape.costs === 'blocked' ? <Text style={styles.error}>Costs are needed to close. Ask the Admin to add them.</Text> : null}
      {failure ? <Text style={styles.error}>{failure}</Text> : null}
      <Button label="Verify and close" tone="gold" disabled={busy || shape.costs === 'blocked'} onPress={() => void send()} />
    </Sheet>
  );
}

function Field({ label, value, onChange, error, prefix, suffix, decimal = false }: { label: string; value: string; onChange: (text: string) => void; error?: string; prefix?: string; suffix?: string; decimal?: boolean }) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={styles.label}>{label.toUpperCase()}</Text>
      <View style={[styles.field, error && { borderColor: ui.lateFg }]}>
        {prefix ? <Text style={styles.affix}>{prefix}</Text> : null}
        <SheetInput value={value} onChangeText={onChange} keyboardType={decimal ? 'decimal-pad' : 'number-pad'} style={styles.fieldInput} accessibilityLabel={label} />
        {suffix ? <Text style={styles.affix}>{suffix}</Text> : null}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 12, fontWeight: '700', letterSpacing: 0.3, color: ui.muted },
  input: { minHeight: 88, borderRadius: 14, backgroundColor: ui.chip, padding: 12, fontSize: 15, color: ui.ink, textAlignVertical: 'top' },
  error: { fontSize: 14, color: ui.lateFg, fontWeight: '600' },
  segment: { flexDirection: 'row', backgroundColor: ui.chip, borderRadius: 999, padding: 4, minHeight: TOUCH },
  segmentButton: { flex: 1, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: ui.card },
  segmentText: { fontSize: 14, fontWeight: '600', color: ui.mutedStrong },
  field: { flexDirection: 'row', alignItems: 'center', minHeight: TOUCH, borderRadius: 14, backgroundColor: ui.chip, borderWidth: 1, borderColor: 'transparent', paddingHorizontal: 12, gap: 6 },
  fieldInput: { flex: 1, fontSize: 16, color: ui.ink, paddingVertical: 10 },
  affix: { fontSize: 15, color: ui.muted },
});

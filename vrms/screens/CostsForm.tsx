import { Plus, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { failureParts, updateCosts } from '../api/decisions';
import { useTicket } from '../hooks/useTicket';
import {
  canEditCosts,
  costBody,
  costErrors,
  costFormFrom,
  COSTS_LOCK_HINT,
  costsLock,
  costTotal,
  EMPTY_PART,
  PART_DESCRIPTION_MAX,
  partSubtotal,
  pesoText,
  sameCostForm,
  type CostForm,
  type CostPartForm,
} from '../logic/costs';
import type { RepairsScreenProps } from '../navigation';
import { saveDetail } from '../repositories/ticketCache';
import { useVrmsSession } from '../session';
import type { TicketDetail } from '../types';
import { haptic, showToast } from '../ui/feedback';
import { FormChips, FormError, FormLabel, FormNumber, FormScreen, FormText, useFormExit } from '../ui/FormScreen';
import { Button, ErrorLine, SkeletonRows } from '../ui/primitives';
import { ICON, TOUCH, type, ui } from '../ui/tokens';

// QA (defense build): the chief edits costs and parts, as on the web (CostsSection): lump sum or
// itemized parts, labour, a live total. Straight to the server, never queued.

const STALE_COSTS = 'Costs changed since you opened this. Check the current values before saving again.';
const MODES = [
  { id: 'lump' as const, name: 'Lump sum' },
  { id: 'itemized' as const, name: 'Itemized' },
];

export function CostsFormScreen({ navigation, route }: RepairsScreenProps<'CostsForm'>) {
  const { userId, offline } = useVrmsSession();
  const state = useTicket(userId, route.params.ticketId, !offline);
  const ticket = state.ticket as TicketDetail | null;
  // Filled once, when the ticket first shows: a reload after a 409 keeps what was typed
  const [start, setStart] = useState<CostForm | null>(null);
  const [form, setForm] = useState<CostForm | null>(null);
  // The version the fields were filled from: Save sends it, so the server refuses (409) when the
  // costs changed since, even if a newer copy of the ticket arrived while the form was open.
  // After a 409 it is null: the next Save sends the freshly loaded version, the typed values kept
  const [filledFrom, setFilledFrom] = useState<string | null>(null);
  if (ticket && !start) {
    const first = costFormFrom(ticket);
    setStart(first);
    setForm(first);
    setFilledFrom(ticket.updatedAt);
  }
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { cancel, done, guard } = useFormExit(Boolean(form && start && !sameCostForm(form, start)));

  if (!ticket || !form) {
    return (
      <FormScreen title="Costs and parts" action={{ label: '…', onPress: () => undefined, disabled: true }} onCancel={cancel}>
        {state.error ? <ErrorLine message={state.error} onRetry={() => void state.reload()} /> : <SkeletonRows count={3} />}
      </FormScreen>
    );
  }

  const errors = costErrors(form);
  const shown = tried ? errors : null;
  const locks = costsLock(ticket);
  const set = (change: Partial<CostForm>) => setForm({ ...form, ...change });
  const setPart = (index: number, change: Partial<CostPartForm>) =>
    set({ parts: form.parts.map((part, at) => (at === index ? { ...part, ...change } : part)) });

  const send = async () => {
    setTried(true);
    setFailure(null);
    if (errors) return haptic.warning();
    if (offline) {
      haptic.warning();
      return setFailure('Costs need a connection');
    }
    setBusy(true);
    try {
      const detail = await updateCosts(ticket.id, costBody(form, filledFrom ?? ticket.updatedAt));
      await saveDetail(userId, detail).catch(() => undefined);
      haptic.success();
      showToast('Costs saved', { description: `${ticket.vehiclePlate} · ${pesoText(costTotal(form))}` });
      done(() => navigation.goBack());
    } catch (caught) {
      haptic.warning();
      const { status, message } = failureParts(caught);
      if (status === null) return setFailure('Costs need a connection');
      if (status !== 409) return setFailure(message ?? 'Costs didn’t save. Try again.');
      // Stale: keep the typed values; the reload gives the next save the new version
      setFilledFrom(null);
      await state.reload();
      setFailure(STALE_COSTS);
    } finally {
      setBusy(false);
    }
  };

  // A reload showed the ticket left the states where costs can change
  if (!canEditCosts(ticket)) {
    return (
      <FormScreen title="Costs and parts" plate={ticket.vehiclePlate} action={{ label: 'Close', onPress: () => navigation.goBack() }} onCancel={() => navigation.goBack()}>
        <Text style={type.body}>Costs can’t be changed on this ticket now. It may have moved on, or you may not have the right to edit costs.</Text>
      </FormScreen>
    );
  }

  return (
    <FormScreen
      title="Costs and parts"
      plate={ticket.vehiclePlate}
      hint={locks ? COSTS_LOCK_HINT : 'The Admin and the history see what you save.'}
      action={{ label: locks ? 'Save and lock' : 'Save', onPress: () => void send(), disabled: busy }}
      onCancel={cancel}
      guard={guard}
    >
      <FormLabel text="How parts are entered" />
      <FormChips label="How parts are entered" options={MODES} picked={form.mode} onPick={(mode) => set({ mode })} />
      {form.mode === 'lump' ? (
        <FormNumber label="Parts" value={form.partsCost} onChange={(partsCost) => set({ partsCost })} error={shown?.partsCost} prefix="₱" placeholder="0.00" decimal />
      ) : (
        <View style={{ gap: 4 }}>
          {form.parts.map((part, index) => {
            const rowErrors = shown?.rows[index];
            return (
              <View key={index} style={styles.part}>
                <View style={styles.partHead}>
                  <Text style={styles.partTitle}>Part {index + 1}</Text>
                  <Text style={styles.subtotal}>{pesoText(partSubtotal(part))}</Text>
                  {form.parts.length > 1 ? (
                    <Pressable
                      onPress={() => set({ parts: form.parts.filter((_, at) => at !== index) })}
                      style={styles.remove}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove part ${index + 1}`}
                    >
                      <Trash2 size={ICON.md} color={ui.lateFg} />
                    </Pressable>
                  ) : null}
                </View>
                <FormText
                  value={part.description}
                  onChange={(description) => setPart(index, { description })}
                  max={PART_DESCRIPTION_MAX}
                  minHeight={48}
                  error={rowErrors?.description}
                  placeholder="What part, e.g. Brake pads (front)"
                  accessibilityLabel={`Part ${index + 1} description`}
                />
                <View style={styles.pair}>
                  <View style={styles.cell}>
                    <FormNumber label="Unit cost" value={part.unitCost} onChange={(unitCost) => setPart(index, { unitCost })} error={rowErrors?.unitCost} prefix="₱" placeholder="0.00" decimal />
                  </View>
                  <View style={styles.qty}>
                    <FormNumber label="Qty" value={part.quantity} onChange={(quantity) => setPart(index, { quantity })} error={rowErrors?.quantity} placeholder="1" />
                  </View>
                </View>
              </View>
            );
          })}
          <FormError text={shown?.parts} />
          <Button label="Add a part" icon={Plus} tone="soft" onPress={() => set({ parts: [...form.parts, EMPTY_PART] })} />
        </View>
      )}
      <FormNumber label="Labour" value={form.laborCost} onChange={(laborCost) => set({ laborCost })} error={shown?.laborCost} prefix="₱" placeholder="0.00" decimal />
      <View style={styles.total} accessibilityLiveRegion="polite">
        <Text style={type.body}>Total</Text>
        <Text style={styles.totalValue}>{pesoText(costTotal(form))}</Text>
      </View>
      <FormError text={failure} />
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  part: { gap: 8, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: ui.hairline },
  partHead: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: TOUCH },
  partTitle: { flex: 1, fontSize: 15, fontWeight: '600', color: ui.ink },
  subtotal: { fontFamily: 'monospace', fontSize: 14, color: ui.body },
  remove: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
  pair: { flexDirection: 'row', gap: 10 },
  cell: { flex: 1, minWidth: 0 },
  qty: { width: 96 },
  total: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', paddingTop: 12, borderTopWidth: 1, borderTopColor: ui.hairline },
  totalValue: { fontFamily: 'monospace', fontSize: 18, fontWeight: '700', color: ui.ink },
});

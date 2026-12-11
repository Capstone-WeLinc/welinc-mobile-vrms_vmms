import { useState } from 'react';

import { failureParts } from '../api/decisions';
import { returnShopJob } from '../api/outsource';
import { useTicket } from '../hooks/useTicket';
import { RETURN_REASON_MAX, returnReasonError, shopDecisionFailure } from '../logic/outsource';
import type { RepairsScreenProps } from '../navigation';
import { saveDetail } from '../repositories/ticketCache';
import { useVrmsSession } from '../session';
import type { TicketDetail } from '../types';
import { haptic, showToast } from '../ui/feedback';
import { FormError, FormLabel, FormScreen, FormText, useFormExit } from '../ui/FormScreen';

// Spec 0038, 0004 AC-45: return the shop job's close to the person who closed it, with what to
// fix. The ticket goes back to Outsourced. Online only.

export function ReturnShopJobFormScreen({ navigation, route }: RepairsScreenProps<'ReturnShopJobForm'>) {
  const { userId, offline } = useVrmsSession();
  const state = useTicket(userId, route.params.ticketId, !offline);
  const ticket = state.ticket as TicketDetail | null;
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { cancel, done, guard } = useFormExit(reason.trim().length > 0);
  const error = returnReasonError(reason);

  const send = async () => {
    setTried(true);
    if (error) return haptic.warning();
    if (offline || !ticket) {
      haptic.warning();
      return setFailure(offline ? 'Decisions need a connection' : 'The ticket is still loading');
    }
    setBusy(true);
    setFailure(null);
    try {
      const { ticket: detail } = await returnShopJob(ticket.id, reason, ticket.updatedAt);
      await saveDetail(userId, detail).catch(() => undefined);
      haptic.success();
      showToast('Shop job returned', { description: `${ticket.outsourceJob?.closedByName ?? 'The closer'} sees what to fix.` });
      done(() => navigation.goBack());
    } catch (caught) {
      const parts = failureParts(caught);
      const outcome = shopDecisionFailure(parts.status, parts.code, parts.message);
      haptic.warning();
      if (outcome.kind === 'refresh') {
        showToast(outcome.message, { kind: 'err' });
        done(() => navigation.goBack());
        return;
      }
      setFailure(outcome.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormScreen
      title="Return the shop job?"
      plate={route.params.plate}
      hint={`${ticket?.outsourceJob?.closedByName ?? 'The closer'} sees your reason and submits the close again.`}
      action={{ label: 'Return', onPress: () => void send(), disabled: busy }}
      onCancel={cancel}
      guard={guard}
    >
      <FormLabel text="What to fix" />
      <FormText value={reason} onChange={setReason} max={RETURN_REASON_MAX} error={tried ? error : null} autoFocus placeholder="Say what needs to change" accessibilityLabel="What to fix" />
      <FormError text={failure} />
    </FormScreen>
  );
}

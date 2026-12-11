import { useState } from 'react';

import { failureParts } from '../api/decisions';
import { declineExpedite } from '../api/integrations';
import { DECLINE_MAX, declineReasonError, expediteFailure } from '../logic/expedite';
import type { RepairsScreenProps } from '../navigation';
import { saveDetail } from '../repositories/ticketCache';
import { useVrmsSession } from '../session';
import { haptic, showToast } from '../ui/feedback';
import { FormError, FormLabel, FormScreen, FormText, useFormExit } from '../ui/FormScreen';

// Spec 0029 (child 0003), AC-19: Decline a BMS expedite request, with a reason of 5 to 500
// characters that BMS hears. Online only.

export function DeclineExpediteFormScreen({ navigation, route }: RepairsScreenProps<'DeclineExpediteForm'>) {
  const { userId, offline } = useVrmsSession();
  const { requestId, jobOrderNumber, plate } = route.params;
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { cancel, done, guard } = useFormExit(reason.trim().length > 0);
  const error = declineReasonError(reason);

  const send = async () => {
    setTried(true);
    if (error) return haptic.warning();
    if (offline) {
      haptic.warning();
      return setFailure('Decisions need a connection');
    }
    setBusy(true);
    setFailure(null);
    try {
      const detail = await declineExpedite(requestId, reason);
      await saveDetail(userId, detail).catch(() => undefined);
      haptic.success();
      showToast(`Declined ${jobOrderNumber}`, { description: 'BMS is told.' });
      done(() => navigation.goBack());
    } catch (caught) {
      const parts = failureParts(caught);
      const outcome = expediteFailure(parts.status, parts.code, parts.message, jobOrderNumber);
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
      title={`Decline ${jobOrderNumber}?`}
      plate={plate}
      hint="BMS is told your reason. The ticket stays as it is."
      action={{ label: 'Decline request', tone: 'danger', onPress: () => void send(), disabled: busy }}
      onCancel={cancel}
      guard={guard}
    >
      <FormLabel text="Why" />
      <FormText value={reason} onChange={setReason} max={DECLINE_MAX} error={tried ? error : null} autoFocus placeholder="Say why it can't go faster" accessibilityLabel="Reason" />
      <FormError text={failure} />
    </FormScreen>
  );
}

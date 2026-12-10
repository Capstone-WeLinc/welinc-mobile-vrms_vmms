import { useState } from 'react';
import { Text } from 'react-native';

import { queueFlag, queueNotFollowed } from '../actions';
import { FLAG_REASONS, NOT_FOLLOWED_REASONS, NOTE_MAX, noteError } from '../logic/knownFixes';
import type { RepairsScreenProps } from '../navigation';
import { useVrmsSession } from '../session';
import type { FixReason } from '../sync/replayRules';
import { haptic, showQueued, showToast } from '../ui/feedback';
import { FormChips, FormLabel, FormScreen, FormText, useFormExit } from '../ui/FormScreen';
import { type } from '../ui/tokens';

// VRMS spec 0044 AC-46: Flag a guide (and Not followed when "Other" needs words). Typed input is
// a full screen form; both go through the outbox, so they work offline.

export function FixFlagFormScreen({ navigation, route }: RepairsScreenProps<'FixFlagForm'>) {
  const { userId, offline } = useVrmsSession();
  const { entryId, kind, ticketId, issueId } = route.params;
  const flag = kind === 'FLAG';
  const [reason, setReason] = useState<FixReason | null>(flag ? null : 'OTHER');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const { cancel, done, guard } = useFormExit(note.trim().length > 0 || (flag && reason !== null));
  const error = noteError(reason, note);

  const send = async () => {
    setTried(true);
    if (!reason || error) return haptic.warning();
    setBusy(true);
    try {
      const payload = { entryId, reason, ...(note.trim() ? { note: note.trim() } : {}), ...(issueId ? { issueId } : {}) };
      if (flag) await queueFlag(userId, ticketId, { ...payload, kind: 'FLAG' });
      else await queueNotFollowed(userId, ticketId!, { ...payload, issueId: issueId!, kind: 'NOT_FOLLOWED' });
      haptic.success();
      if (offline) showQueued();
      else showToast(flag ? 'Guide flagged' : 'Reason sent');
      done(() => navigation.goBack());
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormScreen title={flag ? 'Flag this guide' : 'Why not?'} action={{ label: 'Send', onPress: () => void send(), disabled: busy || !reason }} onCancel={cancel} guard={guard}>
      <FormLabel text="What is wrong?" />
      <FormChips options={flag ? FLAG_REASONS : NOT_FOLLOWED_REASONS} picked={reason} onPick={setReason} label="Reason" />
      <FormLabel text={reason === 'OTHER' ? 'Note' : 'Note (optional)'} />
      <FormText value={note} onChange={setNote} max={NOTE_MAX} error={tried ? error : null} accessibilityLabel="Note" />
      {reason === 'UNSAFE' ? <Text style={type.cap}>Everyone sees an Unsafe warning on this guide until it is cleared.</Text> : null}
    </FormScreen>
  );
}

import { useFocusEffect } from '@react-navigation/native';
import { Lightbulb } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { suggestReason, type LocalSuggestions, type MenuItem } from '../../logic/ticketRules';
import type { RepairsScreenProps } from '../../navigation';
import { readMeta, writeMeta } from '../../repositories/ticketCache';
import type { TicketDetail, VrmsPermissions } from '../../types';
import { showToast } from '../../ui/feedback';
import { Button, Card } from '../../ui/primitives';
import { type, ui } from '../../ui/tokens';
import type { TicketExtras } from '../../screens/RepairTicketScreen';

// VRMS spec 0035 child 0002, the mechanic's extras on the ticket: Ask for a transfer (AC-21) and
// the Suggest card (AC-23). Both open full screen forms (screens/MechanicForms.tsx).

export function useMechanicExtras(navigation: RepairsScreenProps<'Ticket'>['navigation'], offline: boolean, permissions: VrmsPermissions | null): TicketExtras {
  const [local, setLocal] = useState<LocalSuggestions>({});

  // Re-read on focus: the suggestion form marks the issue as sent before it pops back.
  useFocusEffect(
    useCallback(() => {
      void readMeta<LocalSuggestions>('vrms_suggestions_local').then((value) => setLocal(value ?? {})).catch(() => undefined);
    }, []),
  );

  const remember = useCallback(
    (issueId: string, state: 'dismissed' | 'sent') => {
      const next = { ...local, [issueId]: { state, at: new Date().toISOString() } };
      setLocal(next);
      void writeMeta('vrms_suggestions_local', next).catch(() => undefined);
    },
    [local],
  );

  const extras: TicketExtras = {
    suggestableIssues: (row) => row.issues.filter((issue) => suggestReason(issue, { permissions, review: false, local })).length,
    onMenu: (item: MenuItem, row: TicketDetail) => {
      if (item === 'transfer') {
        if (offline) return showToast('Asking for a transfer needs a connection to load the reasons');
        navigation.navigate('TransferForm', { ticketId: row.id });
      } else if (item === 'suggest') {
        const issue = row.issues.find((one) => suggestReason(one, { permissions, review: false, local })) ?? row.issues[0];
        if (issue) navigation.navigate('SuggestFixForm', { ticketId: row.id, issueId: issue.id });
      }
    },
    renderIssueFooter: (issue, row) => {
      const reason = suggestReason(issue, { permissions, review: false, local });
      if (!reason) return null;
      return (
        <Card style={styles.suggestCard}>
          <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
            <Lightbulb size={20} color={ui.navy} />
            <Text style={[type.body, { flex: 1 }]}>
              {reason.kind === 'CHANGE' ? 'You changed the known fix’s steps. Share them so the next mechanic gets them?' : 'This keeps coming back across the fleet. Suggest it as a known fix?'}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button label="Not now" tone="line" style={{ flex: 1 }} onPress={() => remember(issue.id, 'dismissed')} />
            <Button label="Suggest" tone="navy" style={{ flex: 1 }} onPress={() => navigation.navigate('SuggestFixForm', { ticketId: row.id, issueId: issue.id })} />
          </View>
        </Card>
      );
    },
  };

  return extras;
}

const styles = StyleSheet.create({
  suggestCard: { marginHorizontal: 12, marginTop: 8, padding: 14, gap: 12, backgroundColor: ui.navyTint },
});

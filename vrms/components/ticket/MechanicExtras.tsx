import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { suggestedIssue, suggestionMark, suggestReason, type LocalSuggestions, type MenuItem } from '../../logic/ticketRules';
import type { RepairsScreenProps } from '../../navigation';
import { readMeta, writeMeta } from '../../repositories/ticketCache';
import type { TicketDetail, VrmsPermissions } from '../../types';
import { showToast } from '../../ui/feedback';
import { Button, Card } from '../../ui/primitives';
import { TOUCH } from '../../ui/tokens';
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
    suggestionOf: (issueId, rows) => suggestionMark(issueId, rows, local),
    // A refused suggestion that was dismissed can be made again
    onDismissed: (row) => {
      const issueId = suggestedIssue(row);
      if (!issueId) return;
      const { [issueId]: _gone, ...next } = local;
      setLocal(next);
      void writeMeta('vrms_suggestions_local', next).catch(() => undefined);
    },
    renderIssueFooter: (issue, row) => {
      const reason = suggestReason(issue, { permissions, review: false, local });
      if (!reason) return null;
      const came = issue.knowledgeHint?.recurringCount ?? 0;
      return (
        <Card style={styles.suggestCard}>
          <Text style={styles.title}>{reason.kind === 'CHANGE' ? 'Your steps worked. Update the known fix?' : 'No known fix for this yet'}</Text>
          <Text style={styles.text}>
            {reason.kind === 'CHANGE'
              ? `You changed ${reason.added.length + reason.reworded.length}. Pass them on so the next mechanic gets them?`
              : `${came > 1 ? `This came up ${came} times with no known fix. ` : ''}Save what worked for the next mechanic?`}
          </Text>
          <View style={styles.actions}>
            <Button label={reason.kind === 'CHANGE' ? 'Suggest the change' : 'Suggest a fix'} style={styles.button} onPress={() => navigation.navigate('SuggestFixForm', { ticketId: row.id, issueId: issue.id })} />
            <Pressable onPress={() => remember(issue.id, 'dismissed')} style={styles.notNow} accessibilityRole="button">
              <Text style={styles.notNowText}>Not now</Text>
            </Pressable>
          </View>
        </Card>
      );
    },
  };

  return extras;
}

const styles = StyleSheet.create({
  suggestCard: { marginHorizontal: 12, marginTop: 10, paddingHorizontal: 14, paddingVertical: 12, gap: 6, borderRadius: 14, borderWidth: 1, borderColor: '#e4defc', backgroundColor: '#f5f3ff', elevation: 0 },
  title: { fontSize: 15, fontWeight: '600', color: '#3b1d8f' },
  text: { fontSize: 14, lineHeight: 20, color: '#4c3a8f' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  button: { minHeight: TOUCH, borderRadius: 12 },
  notNow: { minHeight: TOUCH, justifyContent: 'center', paddingHorizontal: 10 },
  notNowText: { fontSize: 14, fontWeight: '600', color: '#4c3a8f' },
});

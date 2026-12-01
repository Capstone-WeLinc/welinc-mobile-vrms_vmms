import { useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';

import {
  NOTE_MAX,
  buildResolutions,
  initialDrafts,
  validateDrafts,
  type DraftErrors,
  type ResolutionDraft,
} from '../logic/resolutions';
import { colors } from '../theme';
import type { TicketIssue } from '../types';

type Props = {
  visible: boolean;
  title: string;
  issues: TicketIssue[];
  busy: boolean;
  /** A server refusal: under the issues it names, else at the top. */
  serverErrors: DraftErrors | null;
  serverMessage: string | null;
  onSend: (resolutions: ReturnType<typeof buildResolutions>) => void;
  onCancel: () => void;
};

// VRMS spec 0035, AC-9: one block per issue; what was typed stays when the server refuses
export function ResolutionSheet({
  visible,
  title,
  issues,
  busy,
  serverErrors,
  serverMessage,
  onSend,
  onCancel,
}: Props) {
  const [drafts, setDrafts] = useState<Record<string, ResolutionDraft>>(() => initialDrafts(issues));
  const [errors, setErrors] = useState<DraftErrors>({});

  // A fresh sheet each time it opens, from the ticket as it is now
  useEffect(() => {
    if (!visible) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDrafts(initialDrafts(issues));
    setErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (serverErrors) setErrors(serverErrors);
  }, [serverErrors]);

  const update = (issueId: string, patch: Partial<ResolutionDraft>) => {
    setDrafts((current) => ({ ...current, [issueId]: { ...current[issueId], ...patch } }));
    setErrors((current) => {
      if (!current[issueId]) return current;
      const next = { ...current };
      delete next[issueId];
      return next;
    });
  };

  const send = () => {
    const found = validateDrafts(issues, drafts);
    setErrors(found);
    if (Object.keys(found).length === 0) onSend(buildResolutions(issues, drafts));
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={busy ? undefined : onCancel}>
      <Pressable style={styles.scrim} onPress={busy ? undefined : onCancel} accessibilityLabel="Close" />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.sheet}>
        <Text style={styles.title}>{title}</Text>
        {serverMessage && !serverErrors ? <Text style={styles.error}>{serverMessage}</Text> : null}
        <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent} keyboardShouldPersistTaps="handled">
          {issues.map((issue, index) => {
            const draft = drafts[issue.id] ?? { note: '', hours: '', followed: true };
            const linked = Boolean(issue.knowledgeEntry);
            const issueErrors = errors[issue.id];
            return (
              <View key={issue.id} style={styles.block}>
                <Text style={styles.issue}>
                  {index + 1}. {issue.description}
                </Text>

                <Text style={styles.label}>What fixed it{linked ? ' (optional)' : ''}</Text>
                <TextInput
                  accessibilityLabel={`What fixed issue ${index + 1}`}
                  value={draft.note}
                  onChangeText={(note) => update(issue.id, { note })}
                  multiline
                  maxLength={NOTE_MAX + 50}
                  editable={!busy}
                  style={[styles.input, styles.note, issueErrors?.note && styles.inputError]}
                />
                {issueErrors?.note ? <Text style={styles.fieldError}>{issueErrors.note}</Text> : null}

                <Text style={styles.label}>Hours spent (optional)</Text>
                <TextInput
                  accessibilityLabel={`Hours spent on issue ${index + 1}`}
                  value={draft.hours}
                  onChangeText={(hours) => update(issue.id, { hours })}
                  keyboardType="decimal-pad"
                  placeholder="e.g. 1.5"
                  placeholderTextColor={colors.mutedForeground}
                  editable={!busy}
                  style={[styles.input, styles.hours, issueErrors?.hours && styles.inputError]}
                />
                {issueErrors?.hours ? <Text style={styles.fieldError}>{issueErrors.hours}</Text> : null}

                {linked ? (
                  <View style={styles.switchRow}>
                    <Text style={styles.switchLabel}>Followed the known fix</Text>
                    <Switch
                      accessibilityLabel={`Followed the known fix for issue ${index + 1}`}
                      value={draft.followed}
                      onValueChange={(followed) => update(issue.id, { followed })}
                      disabled={busy}
                      trackColor={{ true: colors.primary, false: colors.border }}
                    />
                  </View>
                ) : null}
              </View>
            );
          })}
        </ScrollView>
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            onPress={onCancel}
            disabled={busy}
            style={[styles.button, styles.secondary]}
          >
            <Text style={styles.secondaryText}>Cancel</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={send}
            disabled={busy}
            style={[styles.button, styles.primary, busy && styles.disabled]}
          >
            <Text style={styles.primaryText}>{busy ? 'Sending…' : 'Send for verification'}</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.4)' },
  sheet: {
    maxHeight: '88%',
    backgroundColor: colors.card,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingTop: 20,
  },
  title: { fontSize: 18, fontWeight: '700', color: colors.foreground, paddingHorizontal: 20 },
  error: { fontSize: 14, color: colors.destructive, paddingHorizontal: 20, paddingTop: 8 },
  body: { flexGrow: 0 },
  bodyContent: { padding: 20, gap: 16 },
  block: { gap: 6 },
  issue: { fontSize: 15, fontWeight: '600', color: colors.foreground },
  label: { fontSize: 13, fontWeight: '600', color: colors.mutedStrong, marginTop: 4 },
  input: {
    borderWidth: 1,
    borderColor: colors.input,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.foreground,
    backgroundColor: colors.card,
  },
  note: { minHeight: 88, textAlignVertical: 'top' },
  hours: { width: 120 },
  inputError: { borderColor: colors.destructive },
  fieldError: { fontSize: 13, color: colors.destructive },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48 },
  switchLabel: { fontSize: 15, color: colors.foreground },
  actions: {
    flexDirection: 'row',
    gap: 12,
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  button: { flex: 1, minHeight: 48, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  secondary: { backgroundColor: colors.secondary },
  secondaryText: { fontSize: 15, fontWeight: '600', color: colors.foreground },
  primary: { backgroundColor: colors.primary },
  primaryText: { fontSize: 15, fontWeight: '600', color: colors.primaryForeground },
  disabled: { opacity: 0.5 },
});

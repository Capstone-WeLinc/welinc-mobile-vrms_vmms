import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { colors } from '../theme';

type Props = {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

/** A bottom sheet that asks before a move (spec 0035, AC-8). */
export function ConfirmSheet({ visible, title, message, confirmLabel, busy, onConfirm, onCancel }: Props) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onCancel}>
      <Pressable style={styles.scrim} onPress={busy ? undefined : onCancel} accessibilityLabel="Close" />
      <View style={styles.sheet}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.message}>{message}</Text>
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
            onPress={onConfirm}
            disabled={busy}
            style={[styles.button, styles.primary, busy && styles.busy]}
          >
            <Text style={styles.primaryText}>{busy ? 'Saving…' : confirmLabel}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.4)' },
  sheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: 20,
    paddingBottom: 32,
    gap: 8,
  },
  title: { fontSize: 18, fontWeight: '700', color: colors.foreground },
  message: { fontSize: 15, lineHeight: 21, color: colors.mutedStrong },
  actions: { flexDirection: 'row', gap: 12, marginTop: 12 },
  button: { flex: 1, minHeight: 48, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  primary: { backgroundColor: colors.primary },
  primaryText: { color: colors.primaryForeground, fontWeight: '600', fontSize: 15 },
  secondary: { borderWidth: 1, borderColor: colors.border },
  secondaryText: { color: colors.foreground, fontWeight: '600', fontSize: 15 },
  busy: { opacity: 0.7 },
});

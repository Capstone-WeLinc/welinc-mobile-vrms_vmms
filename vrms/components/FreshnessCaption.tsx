import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

import { freshnessLine } from '../logic/cacheRules';
import { TOUCH, ui } from '../ui/tokens';

// VRMS spec 0035, AC-6 (build 5, U-2): how old the list on screen is, so nobody works from a stale
// copy without knowing. Quiet while fresh; a failed refresh can be tried again with a tap.
export function FreshnessCaption({
  fetchedAt,
  failed,
  offline,
  onRetry,
}: {
  fetchedAt: string | null;
  failed: boolean;
  offline: boolean;
  onRetry: () => void;
}) {
  // The age moves on while the screen stays open
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const line = freshnessLine({ fetchedAt, failed, offline }, now);
  if (!line) return null;
  const retryable = failed && !offline;
  return (
    <Pressable
      onPress={retryable ? onRetry : undefined}
      disabled={!retryable}
      accessibilityRole={retryable ? 'button' : 'text'}
      accessibilityHint={retryable ? 'Tries to refresh the list again' : undefined}
      style={styles.row}
    >
      <Text style={[styles.text, retryable && styles.failed]}>
        {line}
        {retryable ? <Text style={styles.retry}> · Try again</Text> : null}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: TOUCH, justifyContent: 'center', paddingHorizontal: 20 },
  text: { fontSize: 13, color: ui.muted },
  failed: { color: ui.body },
  retry: { color: ui.navy, fontWeight: '600' },
});

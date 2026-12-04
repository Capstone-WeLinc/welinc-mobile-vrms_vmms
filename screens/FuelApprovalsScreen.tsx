import { ChevronLeft } from "lucide-react-native";
import { useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { FormField } from "../components/FormField";
import { acknowledgeFuelAnomaly } from "../services/NotificationService";
import type { FuelApprovals } from "../services/useFuelApprovals";
import { Button, Card, Plate } from "../vrms/ui/primitives";
import { ui } from "../vrms/ui/tokens";

// Row 76: VMMS's critical fuel anomalies for the chief mechanic, opened from the Inbox's row.

type Props = {
  source: FuelApprovals;
  onBack: () => void;
  /** Reloads the notifications, which an acknowledgment changes. */
  onRefresh: () => void | Promise<void>;
};

export function FuelApprovalsScreen({ source, onBack, onRefresh }: Props) {
  const insets = useSafeAreaInsets();
  const { pending, loading } = source;
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pulling, setPulling] = useState(false);
  const error = saveError ?? source.error;

  const acknowledge = async (id: string) => {
    setSaving((current) => ({ ...current, [id]: true }));
    setSaveError(null);
    try {
      await acknowledgeFuelAnomaly(id, remarks[id]?.trim() || undefined);
      setRemarks((current) => ({ ...current, [id]: "" }));
      await source.refresh();
      await onRefresh();
    } catch (failure) {
      setSaveError(failure instanceof Error ? failure.message : "Unable to acknowledge this fuel anomaly.");
    } finally {
      setSaving(({ [id]: _done, ...rest }) => rest);
    }
  };

  const pull = async () => {
    if (pulling) return;
    setPulling(true);
    setSaveError(null);
    try {
      await onRefresh();
      await source.refresh();
    } catch {
      // The Inbox says when its own updates fail to load
    } finally {
      setPulling(false);
    }
  };

  return (
    <View style={[styles.page, { paddingTop: insets.top }]}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back to Inbox" onPress={onBack} style={styles.back}>
        <ChevronLeft size={22} color={ui.navy} strokeWidth={2.2} />
        <Text style={styles.backText}>Inbox</Text>
      </Pressable>
      <Text accessibilityRole="header" style={styles.title}>Fuel approvals</Text>
      <KeyboardAwareScrollView
        testID="fuel-approvals-scroll-view"
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
        keyboardShouldPersistTaps="handled"
        bottomOffset={80}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={() => void pull()} colors={[ui.navy]} tintColor={ui.navy} />}
      >
        <Text style={styles.text}>Review and acknowledge open fuel anomalies that have reached the 7-day critical stage.</Text>
        {loading ? <ActivityIndicator accessible accessibilityLabel="Loading fuel approvals" accessibilityRole="progressbar" color={ui.navy} /> : null}
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        {!loading && !error && pending.length === 0 ? <Text style={styles.text}>No critical fuel approvals pending.</Text> : null}
        {pending.map((item) => (
          <Card key={item.id} style={styles.card}>
            <View>
              <Plate plate={item.vehicle.plateNumber} />
              <Text style={styles.critical}>Critical fuel anomaly</Text>
            </View>
            <Text style={styles.text}>{item.efficiency.toFixed(1)} km/L vs. {item.rollingAverage.toFixed(1)} km/L rolling average</Text>
            <Text style={styles.text}>{item.note?.trim() || "Operations has not added a resolution note."}</Text>
            <FormField
              label="Remark"
              placeholder="Optional acknowledgment remark"
              value={remarks[item.id] ?? ""}
              onChange={(value) => setRemarks((current) => ({ ...current, [item.id]: value }))}
              multiline
            />
            <Button label={saving[item.id] ? "Saving…" : "Acknowledge anomaly"} disabled={Boolean(saving[item.id])} onPress={() => void acknowledge(item.id)} />
          </Card>
        ))}
      </KeyboardAwareScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: ui.page },
  back: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 2, minHeight: 48, paddingLeft: 12, paddingRight: 16 },
  backText: { fontSize: 16, color: ui.navy, fontWeight: "600" },
  title: { fontSize: 28, fontWeight: "700", letterSpacing: -0.6, color: ui.ink, paddingHorizontal: 20, paddingBottom: 8 },
  content: { paddingHorizontal: 16, gap: 12 },
  card: { marginHorizontal: 0, padding: 16, gap: 12 },
  critical: { fontSize: 14, fontWeight: "700", color: ui.lateFg, marginTop: 2 },
  text: { fontSize: 14, lineHeight: 20, color: ui.body },
  error: { fontSize: 14, color: ui.lateFg },
});

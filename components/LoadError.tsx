import { Pressable, StyleSheet, Text, View } from "react-native";
import { TriangleAlert } from "lucide-react-native";

import { radius, ui } from "../vrms/ui/tokens";

/** One part of a screen failed to load: a slim line with Retry, and the rest stays. */
export function LoadError({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <View style={styles.box}>
      <TriangleAlert size={17} color={ui.lateFg} strokeWidth={2} />
      <Text accessibilityRole="alert" style={styles.text}>{text}</Text>
      <Pressable accessibilityRole="button" onPress={onRetry} style={styles.retry}>
        <Text style={styles.retryText}>Retry</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: 16, marginTop: 8, paddingLeft: 14, paddingRight: 8, borderRadius: radius.field, borderWidth: 1, borderColor: "#f1c4bf", backgroundColor: ui.card },
  text: { flex: 1, fontSize: 14, color: "#7f1d1d" },
  retry: { minHeight: 48, minWidth: 48, alignItems: "center", justifyContent: "center" },
  retryText: { fontSize: 15, fontWeight: "600", color: ui.navy },
});

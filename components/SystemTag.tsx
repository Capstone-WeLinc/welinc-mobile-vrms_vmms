import { StyleSheet, Text, View } from "react-native";
import { ClipboardCheck, Wrench } from "lucide-react-native";

// Build 3 tap: which system a Today or Inbox row comes from, as a small muted icon and word
// (never a coloured dot). `extra` follows after a middle dot, red when `late`.
export function SystemTag({ system, extra, late }: { system: "VRMS" | "VMMS"; extra?: string; late?: boolean }) {
  const Icon = system === "VRMS" ? Wrench : ClipboardCheck;
  return (
    <View style={styles.row}>
      <Icon size={13} strokeWidth={2} color="#64748b" />
      <Text numberOfLines={1} style={styles.flex}>
        <Text style={styles.label}>{system === "VRMS" ? "Repair" : "Maintenance"}</Text>
        {extra ? <Text style={[styles.label, late && styles.late]}>{` · ${extra}`}</Text> : null}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 3 },
  flex: { flex: 1 },
  label: { fontSize: 13, color: "#64748b" },
  late: { color: "#b42318", fontWeight: "600" },
});

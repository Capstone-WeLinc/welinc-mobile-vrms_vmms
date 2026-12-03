import { Pressable, StyleSheet, Text, View } from "react-native";
import { Search } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { OfflinePill } from "../vrms/ui/primitives";
import { ui } from "../vrms/ui/tokens";

// VRMS spec 0035 child 0002, AC-1 and AC-3: each tab's big title; Dashboard and Maintenance carry
// VMMS's global search in this row (the same overlay as before).

type Props = { title: string; onSearch?: () => void; searchLabel?: string; offline?: boolean };

export function TabTitle({ title, onSearch, searchLabel = "Search", offline }: Props) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.row, { paddingTop: insets.top + 12 }]}>
      <Text accessibilityRole="header" style={styles.title} numberOfLines={1}>
        {title}
      </Text>
      {/* The same Offline pill as the Repairs tab, live on every tab */}
      {offline ? <OfflinePill /> : null}
      {onSearch ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={searchLabel}
          onPress={onSearch}
          hitSlop={4}
          style={({ pressed }) => [styles.icon, pressed && styles.iconPressed]}
        >
          <Search size={20} strokeWidth={2} color="#0f172a" />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 20,
    paddingBottom: 8,
    backgroundColor: ui.page,
  },
  title: { flex: 1, fontSize: 32, fontWeight: "700", letterSpacing: -0.8, lineHeight: 35, color: "#0f172a" },
  icon: { width: 44, height: 44, borderRadius: 999, alignItems: "center", justifyContent: "center", backgroundColor: ui.chip },
  iconPressed: { opacity: 0.7 },
});

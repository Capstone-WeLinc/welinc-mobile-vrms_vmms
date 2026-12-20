import { StyleSheet, Text, View } from "react-native";

import { radius } from "../vrms/ui/tokens";
import { statusText, workOrderStatusColors } from "./workOrderLook";
import type { WorkOrderStatus } from "./workOrderModel";

export function WorkOrderStatusTag({ status, dueAt, overdueAt }: {
  status: WorkOrderStatus;
  dueAt?: string | null;
  overdueAt?: string | null;
}) {
  const colors = workOrderStatusColors(status);
  const label = statusText(status, dueAt, overdueAt);
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={label}
      style={[styles.tag, { backgroundColor: colors.backgroundColor }]}
    >
      <Text style={[styles.label, { color: colors.color }]} maxFontSizeMultiplier={1.3}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tag: {
    minHeight: 24,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
    borderRadius: radius.tag,
  },
  label: { fontSize: 13, fontWeight: "600", includeFontPadding: false },
});

import { StyleSheet, Text, View } from "react-native";

import { radius } from "../vrms/ui/tokens";
import { statusText, workOrderStatusColors } from "./workOrderLook";
import type { WorkOrderStatus } from "./workOrderModel";

export function WorkOrderStatusTag({ status }: { status: WorkOrderStatus }) {
  const colors = workOrderStatusColors(status);
  return (
    <View style={[styles.tag, { backgroundColor: colors.backgroundColor }]}>
      <View
        style={[styles.dot, { backgroundColor: colors.color }]}
        accessibilityElementsHidden
        importantForAccessibility="no"
      />
      <Text style={[styles.label, { color: colors.color }]} maxFontSizeMultiplier={1.2}>
        {statusText(status)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tag: {
    minHeight: 24,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 9,
    borderRadius: radius.pill,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  label: { fontSize: 11, fontWeight: "700", includeFontPadding: false },
});

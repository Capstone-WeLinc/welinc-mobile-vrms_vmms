import { forwardRef, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { LucideIcon } from "lucide-react-native";

import { Button } from "../vrms/ui/primitives";
import { Sheet, type SheetHandle } from "../vrms/ui/Sheet";
import { TOUCH, ui } from "../vrms/ui/tokens";

// Row 76: the app's one confirm, a bottom sheet. A tinted icon, the question, a line or two on
// what happens, the action full width, and Cancel as plain text under it.

export type ConfirmSheetProps = {
  icon: LucideIcon;
  title: string;
  /** What happens, in a line or two. */
  body?: ReactNode;
  confirmLabel: string;
  /** "danger" for something that can't be taken back (red), "navy" otherwise. */
  tone?: "danger" | "navy";
  /** Turns the action off, e.g. while it is sending. */
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

export const ConfirmSheet = forwardRef<SheetHandle, ConfirmSheetProps>(function ConfirmSheet(
  { icon: Icon, title, body, confirmLabel, tone = "navy", busy = false, onConfirm, onCancel },
  ref,
) {
  const danger = tone === "danger";
  return (
    <Sheet ref={ref}>
      <View style={styles.head}>
        <View style={[styles.well, { backgroundColor: danger ? ui.lateBg : ui.navyTint }]}>
          <Icon size={24} color={danger ? ui.lateFg : ui.navy} strokeWidth={2.2} />
        </View>
        <Text accessibilityRole="header" style={styles.title}>{title}</Text>
        {typeof body === "string" ? <Text style={styles.body}>{body}</Text> : body}
      </View>
      <Button label={confirmLabel} tone={danger ? "danger" : "navy"} disabled={busy} onPress={onConfirm} />
      <Pressable accessibilityRole="button" onPress={onCancel} style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}>
        <Text style={styles.cancelText}>Cancel</Text>
      </Pressable>
    </Sheet>
  );
});

const styles = StyleSheet.create({
  head: { alignItems: "center", gap: 8, paddingTop: 4, paddingBottom: 12 },
  well: { width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center", marginBottom: 4 },
  title: { fontSize: 20, fontWeight: "700", color: ui.ink, textAlign: "center" },
  body: { fontSize: 15, lineHeight: 21, color: ui.body, textAlign: "center" },
  cancel: { minHeight: TOUCH, alignItems: "center", justifyContent: "center", borderRadius: 12 },
  pressed: { backgroundColor: ui.softPress },
  cancelText: { fontSize: 16, fontWeight: "600", color: ui.body },
});

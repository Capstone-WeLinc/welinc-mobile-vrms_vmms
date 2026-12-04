import { BottomSheetModalProvider } from "@gorhom/bottom-sheet";
import { MoreHorizontal, Trash2, X } from "lucide-react-native";
import { useRef } from "react";
import { Image, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Sheet, type SheetHandle } from "../vrms/ui/Sheet";
import { TOUCH, ui } from "../vrms/ui/tokens";

type Props = { uri: string; onClose: () => void; onError: () => void; /** Left out when this person can't remove it. */ onRemove?: () => void };

/** B5: a Maintenance part photo, full screen; Remove sits in its "…" menu, like Repairs' viewer. */
export function PartPhotoViewer({ uri, onClose, onError, onRemove }: Props) {
  const insets = useSafeAreaInsets();
  const more = useRef<SheetHandle>(null);
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <GestureHandlerRootView style={styles.page}>
        {/* A Modal is its own window: the app's sheets open behind it, so the viewer hosts its own */}
        <BottomSheetModalProvider>
          <Image source={{ uri }} style={styles.image} resizeMode="contain" onError={onError} accessibilityLabel="Part photo" />
          <View style={[styles.top, { paddingTop: insets.top + 6 }]}>
            <Pressable onPress={onClose} style={styles.round} accessibilityRole="button" accessibilityLabel="Close the photo">
              <X size={22} color="#ffffff" strokeWidth={2.2} />
            </Pressable>
            {onRemove ? (
              <Pressable onPress={() => more.current?.open()} style={styles.round} accessibilityRole="button" accessibilityLabel="More for this photo">
                <MoreHorizontal size={22} color="#ffffff" strokeWidth={2.4} />
              </Pressable>
            ) : null}
          </View>
          <Sheet ref={more}>
            <Pressable onPress={onRemove} style={({ pressed }) => [styles.row, pressed && { backgroundColor: ui.softPress }]} accessibilityRole="button">
              <View style={styles.icon}>
                <Trash2 size={20} color={ui.lateFg} strokeWidth={2} />
              </View>
              <Text style={styles.label}>Remove photo</Text>
            </Pressable>
          </Sheet>
        </BottomSheetModalProvider>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: "#05070f" },
  image: { flex: 1 },
  top: { position: "absolute", top: 0, left: 0, right: 0, flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 12, paddingBottom: 10, backgroundColor: "rgba(5,7,15,0.55)" },
  round: { width: TOUCH, height: TOUCH, borderRadius: TOUCH / 2, backgroundColor: "rgba(255,255,255,0.12)", alignItems: "center", justifyContent: "center" },
  row: { minHeight: 56, flexDirection: "row", alignItems: "center", gap: 14, marginHorizontal: -12, paddingHorizontal: 12, borderRadius: 14 },
  icon: { width: 40, height: 40, borderRadius: 12, backgroundColor: ui.lateBg, alignItems: "center", justifyContent: "center" },
  label: { fontSize: 16, fontWeight: "600", color: ui.lateFg },
});

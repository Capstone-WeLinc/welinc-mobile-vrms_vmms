import { Toaster } from "sonner-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

// Build 3 tap: toasts as a navy snackbar, one line of text with the action (Undo, Retry) as gold
// text at the right, sitting just above the tab bar and the phone's navigation bar.
const TAB_BAR_HEIGHT = 72;

export function ShellToaster() {
  const insets = useSafeAreaInsets();
  return (
    <Toaster
      position="bottom-center"
      offset={TAB_BAR_HEIGHT + insets.bottom + 8}
      visibleToasts={1}
      toastOptions={{
        style: { backgroundColor: "#0f1445", borderColor: "#0f1445", borderRadius: 12, paddingVertical: 12, paddingHorizontal: 16, minHeight: 48 },
        toastContentStyle: { flexDirection: "row", alignItems: "center", gap: 12 },
        titleStyle: { color: "#ffffff", fontSize: 15, fontWeight: "500" },
        descriptionStyle: { color: "#cbd5e1", fontSize: 13 },
        buttonsStyle: { marginTop: 0, marginLeft: "auto" },
        actionButtonStyle: { backgroundColor: "transparent", paddingHorizontal: 8, paddingVertical: 6, minHeight: 36 },
        actionButtonTextStyle: { color: "#e8b800", fontWeight: "700", fontSize: 15 },
      }}
    />
  );
}

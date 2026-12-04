import { Toaster } from "sonner-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ui } from "../vrms/ui/tokens";

// Toast look T2 "Light card": every toast comes from notify() (components/notify.tsx), which
// draws the card itself. The styles below only dress a plain toast() call the same way.
const TAB_BAR_HEIGHT = 72;

export function ShellToaster() {
  const insets = useSafeAreaInsets();
  return (
    <Toaster
      position="bottom-center"
      offset={TAB_BAR_HEIGHT + insets.bottom + 8}
      visibleToasts={1}
      swipeToDismissDirection="left"
      toastOptions={{
        style: {
          backgroundColor: ui.card,
          borderColor: "rgba(15,20,69,0.06)",
          borderRadius: 18,
          paddingVertical: 12,
          paddingHorizontal: 14,
          minHeight: 60,
          boxShadow: "0 12px 32px rgba(15,20,69,0.16)",
        },
        toastContentStyle: { flexDirection: "row", alignItems: "center", gap: 12 },
        titleStyle: { color: ui.ink, fontSize: 15, fontWeight: "600" },
        descriptionStyle: { color: ui.body, fontSize: 13 },
        buttonsStyle: { marginTop: 0, marginLeft: "auto" },
        actionButtonStyle: { backgroundColor: "transparent", paddingHorizontal: 10, minHeight: 44, justifyContent: "center" },
        actionButtonTextStyle: { color: ui.navy, fontWeight: "700", fontSize: 15 },
      }}
    />
  );
}

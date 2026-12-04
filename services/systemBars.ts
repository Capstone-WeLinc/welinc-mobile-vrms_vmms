import { requireOptionalNativeModule } from "expo";
import { AppState, Platform } from "react-native";

type NavigationBarModule = { setStyle(style: "dark" | "light"): Promise<void> };

// The native module directly: NavigationBar.setStyle from the package skips the call when its own
// cached value already says "dark", which is exactly when the phone has put white buttons back.
const navigationBar =
  Platform.OS === "android" ? requireOptionalNativeModule<NavigationBarModule>("ExpoNavigationBar") : null;

/** Dark buttons on the phone's own navigation bar, for the app's light screens. */
export function applyDarkNavigationButtons() {
  navigationBar?.setStyle("dark").catch(() => undefined);
}

/**
 * The plugin's theme value (android:windowLightNavigationBar) is read once, while the splash theme
 * is still on the window, and MIUI resets the buttons on resume, so this sets them again at start
 * and every time the app comes back to the front.
 */
export function keepDarkNavigationButtons(): () => void {
  applyDarkNavigationButtons();
  const sub = AppState.addEventListener("change", (state) => {
    if (state === "active") applyDarkNavigationButtons();
  });
  return () => sub.remove();
}

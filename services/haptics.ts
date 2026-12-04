import * as Haptics from "expo-haptics";
import { Platform } from "react-native";

// VRMS spec 0035 child 0002, AC-6: the app's one haptics helper. Android uses its haptic feedback
// types, which follow the phone's touch feedback setting. Each type picked here works on
// Android 11 (API 30) or older; the newer ones (Toggle_On, Drag_Start, API 34) stay silent on
// many phones (the package gate showed it).
// A failed or missing haptic never breaks the action, so every call swallows its error.

function run(android: Haptics.AndroidHaptics, ios: () => Promise<void>): void {
  const done = Platform.OS === "android" ? Haptics.performAndroidHapticsAsync(android) : ios();
  void done.catch(() => undefined);
}

/**
 * A step ticked or unticked. On Android this one uses the vibrator (impactAsync), not a haptic
 * feedback type, so it buzzes even when the phone's touch vibration is off (the retest showed it).
 */
export function hapticTick(): void {
  const style = Platform.OS === "android" ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light;
  void Haptics.impactAsync(style).catch(() => undefined);
}

/** A move succeeded (Start work, Send for verification, Verify and close, Return, Approve, Reject, Withdraw). */
export function hapticSuccess(): void {
  run(Haptics.AndroidHaptics.Confirm, () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
}

/** A change became Not applied, or a save was refused. */
export function hapticWarning(): void {
  run(Haptics.AndroidHaptics.Reject, () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning));
}

/** A dragged row was dropped in its new place. */
export function hapticDrop(): void {
  run(Haptics.AndroidHaptics.Gesture_End, () => Haptics.selectionAsync());
}

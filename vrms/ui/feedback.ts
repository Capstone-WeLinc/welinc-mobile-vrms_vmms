import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

// VRMS spec 0035 child 0002, AC-5 and AC-6: every message is a toast (the navy look comes from
// the app's Toaster), and the phone answers a tick, a success and a refusal with a haptic.
// Android's haptic types follow the phone's touch feedback setting.

function safely(run: () => Promise<void>): void {
  void run().catch(() => undefined);
}

export const haptic = {
  /** A step ticked or unticked. */
  tick(): void {
    safely(() =>
      Platform.OS === 'android'
        ? Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Segment_Tick)
        : Haptics.selectionAsync(),
    );
  },
  /** Start work, Send, Verify and close, Return, Approve, Reject or Withdraw succeeded. */
  success(): void {
    safely(() =>
      Platform.OS === 'android'
        ? Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Confirm)
        : Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
    );
  },
  /** A change became Not applied, or a save was refused. */
  warning(): void {
    safely(() =>
      Platform.OS === 'android'
        ? Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Reject)
        : Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning),
    );
  },
};

type ToastOptions = { action?: { label: string; onPress: () => void }; description?: string };

/**
 * Loaded on first use: jest's transform list doesn't cover sonner-native yet, and the app's
 * startup test imports this file through today's ticket screen.
 */
export function showToast(message: string, options: ToastOptions = {}): void {
  void import('sonner-native').then(({ toast }) => toast(message, {
    description: options.description,
    action: options.action ? { label: options.action.label, onClick: options.action.onPress } : undefined,
  }));
}

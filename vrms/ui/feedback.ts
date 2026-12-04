import { toast } from 'sonner-native';

import { hapticDrop, hapticSuccess, hapticTick, hapticWarning } from '../../services/haptics';

// VRMS spec 0035 child 0002, AC-5 and AC-6: every message is a toast (the navy look comes from
// the app's Toaster), and the phone answers a tick, a success, a refusal and a drop with the
// app's shared haptics (services/haptics.ts).

export const haptic = {
  /** A step ticked or unticked, a photo swiped. */
  tick: hapticTick,
  /** Start work, Send, Verify and close, Return, Approve, Reject or Withdraw succeeded. */
  success: hapticSuccess,
  /** A change became Not applied, or a save was refused. */
  warning: hapticWarning,
  /** A dragged step dropped into place. */
  drop: hapticDrop,
};

type ToastOptions = { action?: { label: string; onPress: () => void }; description?: string };

export function showToast(message: string, options: ToastOptions = {}): void {
  toast(message, {
    description: options.description,
    action: options.action ? { label: options.action.label, onClick: options.action.onPress } : undefined,
  });
}

import { notify, type NotifyKind } from '../../components/notify';
import { hapticDrop, hapticSuccess, hapticTick, hapticWarning } from '../../services/haptics';

// VRMS spec 0035 child 0002, AC-5 and AC-6: every message is a toast (the shared light card,
// components/notify.tsx), and the phone answers a tick, a success, a refusal and a drop with the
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

type ToastOptions = { action?: { label: string; onPress: () => void }; description?: string; kind?: NotifyKind };

/**
 * Build 5, toast direction T2 (the light card): a short title, an optional second line, and the
 * kind that picks its icon: ok (done), queued (saved on this phone, sends later), err (failed,
 * often with Retry), refused (Not applied, or someone else decided first), info (news).
 */
export function showToast(message: string, options: ToastOptions = {}): void {
  notify({ kind: options.kind, title: message, sub: options.description, action: options.action });
}

/** A change kept in the offline queue: it sends by itself. */
export function showQueued(title = 'Saved on this phone'): void {
  showToast(title, { kind: 'queued', description: 'Sends when you’re back online' });
}

/** A chief decision tried offline: decisions never wait in the queue. */
export function showNeedsConnection(): void {
  showToast('Decisions need a connection', { kind: 'err', description: 'Try again when you’re back online' });
}

/** A refused decision: someone else decided first (refused) or it failed (err). */
export function showDecisionFailure(outcome: { kind: 'refresh' | 'show'; message: string }): void {
  showToast(outcome.message, { kind: outcome.kind === 'refresh' ? 'refused' : 'err' });
}

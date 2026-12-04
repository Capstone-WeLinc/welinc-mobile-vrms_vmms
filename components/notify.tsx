import { Ban, Bell, CircleAlert, CircleCheck, CloudOff, Upload, type LucideIcon } from "lucide-react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { toast } from "sonner-native";

import { ui } from "../vrms/ui/tokens";

// Phone popups, toast look T2 "Light card" (build 5 board, Toasts): a white card above the tab
// bar with a tinted icon well per kind, one line of title, an optional second line and a navy
// text action. The one API for every toast in the app, shell and Repairs alike.

export type NotifyKind = "ok" | "queued" | "err" | "refused" | "progress" | "info";

export type NotifyOptions = {
  /** What happened: ok (done), queued (kept offline), err (failed), refused (not applied), progress, info. Default ok. */
  kind?: NotifyKind;
  title: string;
  /** The optional second line. */
  sub?: string;
  action?: { label: string; onPress: () => void };
  /** 0 to 1, for kind progress: the bar under the title. */
  progress?: number;
  /** Reuse an id to update a toast in place (a progress count). */
  id?: string | number;
  /** Milliseconds; a progress toast stays until it is done. */
  duration?: number;
};

const KIND: Record<NotifyKind, { icon: LucideIcon; well: string; ink: string; label: string }> = {
  ok: { icon: CircleCheck, well: "#e7f6ec", ink: ui.ok, label: "Done" },
  queued: { icon: CloudOff, well: ui.soonBg, ink: ui.soonFg, label: "Saved offline" },
  err: { icon: CircleAlert, well: ui.lateBg, ink: ui.lateFg, label: "Failed" },
  refused: { icon: Ban, well: ui.lateBg, ink: ui.lateFg, label: "Not applied" },
  progress: { icon: Upload, well: ui.navyTint, ink: ui.navy, label: "In progress" },
  info: { icon: Bell, well: ui.navyTint, ink: ui.navy, label: "Update" },
};

let nextId = 0;

/** Shows one toast (the newest replaces the one showing) and returns its id. */
export function notify({ kind = "ok", title, sub, action, progress, id, duration }: NotifyOptions): string | number {
  const toastId = id ?? `notify-${++nextId}`;
  const stays = kind === "progress" && (progress ?? 0) < 1;
  toast.custom(
    <NotifyCard kind={kind} title={title} sub={sub} progress={progress} action={action} onDone={() => toast.dismiss(toastId)} />,
    { id: toastId, duration: stays ? Infinity : duration },
  );
  return toastId;
}

export function dismissNotify(id?: string | number): void {
  toast.dismiss(id);
}

type CardProps = Pick<NotifyOptions, "title" | "sub" | "action" | "progress"> & { kind: NotifyKind; onDone: () => void };

export function NotifyCard({ kind, title, sub, action, progress, onDone }: CardProps) {
  const look = KIND[kind];
  const Icon = look.icon;
  const share = Math.max(0, Math.min(1, progress ?? 0));
  return (
    <View
      style={styles.card}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      accessibilityLabel={[look.label, title, sub].filter(Boolean).join(". ")}
    >
      <View style={[styles.well, { backgroundColor: look.well }]}>
        <Icon size={20} color={look.ink} strokeWidth={2.2} />
      </View>
      <View style={styles.text}>
        <Text style={styles.title} maxFontSizeMultiplier={1.3}>{title}</Text>
        {sub ? <Text style={styles.sub} maxFontSizeMultiplier={1.3}>{sub}</Text> : null}
        {kind === "progress" ? (
          <View style={styles.track} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(share * 100) }}>
            <View style={[styles.fill, { width: `${share * 100}%` }]} />
          </View>
        ) : null}
      </View>
      {action ? (
        <Pressable
          accessibilityRole="button"
          hitSlop={4}
          onPress={() => {
            onDone();
            action.onPress();
          }}
          style={({ pressed }) => [styles.action, pressed && styles.actionPressed]}
        >
          <Text style={styles.actionText} maxFontSizeMultiplier={1.2}>{action.label}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
    paddingLeft: 10,
    paddingRight: 6,
    minHeight: 60,
    borderRadius: 18,
    backgroundColor: ui.card,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: "rgba(15,20,69,0.06)",
    boxShadow: "0 12px 32px rgba(15,20,69,0.16)",
  },
  well: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  text: { flex: 1, minWidth: 0, paddingRight: 4 },
  title: { fontSize: 15, fontWeight: "600", lineHeight: 20, color: ui.ink },
  sub: { fontSize: 13, lineHeight: 18, marginTop: 2, color: ui.body },
  track: { height: 4, borderRadius: 9, marginTop: 8, backgroundColor: ui.chip, overflow: "hidden" },
  fill: { height: 4, borderRadius: 9, backgroundColor: ui.navy },
  action: { minHeight: 44, minWidth: 44, paddingHorizontal: 10, alignItems: "center", justifyContent: "center", borderRadius: 12 },
  actionPressed: { backgroundColor: ui.soft },
  actionText: { fontSize: 15, fontWeight: "700", color: ui.navy },
});

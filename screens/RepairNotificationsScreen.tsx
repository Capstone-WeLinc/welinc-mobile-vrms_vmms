import { useCallback, useEffect, useRef, useState } from "react";
import { BackHandler, Linking, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { BottomSheetBackdrop, BottomSheetModal, BottomSheetView, type BottomSheetBackdropProps } from "@gorhom/bottom-sheet";
import { Bell, ChevronLeft, ChevronRight, Mail, RotateCcw, Smartphone } from "lucide-react-native";
import { toast } from "sonner-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { bellDisabled, bellNote, EMAIL_UNAVAILABLE_TEXT, groupPreferences } from "../vrms/logic/push";
import {
  backToDefault,
  canGoBackToDefault,
  preferenceBanners,
  preferenceMarks,
  resetAll,
  sheetPosition,
  type Mark,
  type PreferenceReset,
  type PreferenceWithExample,
  type VrmsPreferencesSource,
} from "../services/repairNotifications";
import { hapticWarning } from "../services/haptics";

// VRMS spec 0035 child 0002, AC-33 and AC-34 (N2b): Repair notifications. The types by the
// server's groups with three marks each; a tap opens the type's sheet with its push preview,
// the switches, previous and next, and Back to default. Reset to defaults sits in the title row.

const NAVY = "#1a1f6e";

type Props = { source: VrmsPreferencesSource; onBack: () => void };

export function RepairNotificationsScreen({ source, onBack }: Props) {
  const { view, pushPermission, save, error, refresh } = source;
  const insets = useSafeAreaInsets();
  const sheet = useRef<BottomSheetModal>(null);
  const [openType, setOpenType] = useState<string | null>(null);

  // A switch saves at once; a failed save is put back with a toast and Retry
  const retry = useRef<(changes: PreferenceReset[], done?: { title: string; undo: PreferenceReset[] }) => void>(() => undefined);
  const apply = useCallback(
    (changes: PreferenceReset[], done?: { title: string; undo: PreferenceReset[] }) => {
      save(changes)
        .then(() => {
          if (done) toast(done.title, { action: { label: "Undo", onClick: () => void save(done.undo).catch(() => undefined) } });
        })
        .catch(() => {
          hapticWarning();
          toast("Not saved", {
            description: "Couldn't save your notification settings.",
            action: { label: "Retry", onClick: () => retry.current(changes, done) },
          });
        });
    },
    [save],
  );
  useEffect(() => {
    retry.current = apply;
  }, [apply]);

  // Android back closes the open sheet first
  useEffect(() => {
    if (!openType) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      sheet.current?.dismiss();
      return true;
    });
    return () => sub.remove();
  }, [openType]);

  const backdrop = useCallback(
    (props: BottomSheetBackdropProps) => <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} />,
    [],
  );

  const open = (type: string) => {
    setOpenType(type);
    sheet.current?.present();
  };

  if (!view) {
    return (
      <View style={[styles.screen, { paddingTop: insets.top }]}>
        <TitleRow onBack={onBack} />
        {error ? (
          <View style={styles.retryLine}>
            <Text style={styles.error}>{error}</Text>
            <Pressable accessibilityRole="button" onPress={() => void refresh()}>
              <Text style={styles.link}>Retry</Text>
            </Pressable>
          </View>
        ) : (
          <Text style={styles.muted}>Loading…</Text>
        )}
      </View>
    );
  }

  const banners = preferenceBanners(view, pushPermission);
  const reset = resetAll(view.types);
  const current = openType ? (view.types.find((t) => t.type === openType) as PreferenceWithExample | undefined) : undefined;
  const position = openType ? sheetPosition(view.types, openType) : null;

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <TitleRow
        onBack={onBack}
        onReset={
          reset.changes.length
            ? () => apply(reset.changes, { title: "Back to the defaults", undo: reset.undo })
            : undefined
        }
      />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}>
        <View style={styles.legend}>
          {banners.showPush ? <Legend icon="push" label="Push" /> : null}
          <Legend icon="inbox" label="Inbox" />
          {banners.showEmail ? <Legend icon="email" label="Email" /> : null}
        </View>
        {banners.pushBlocked ? (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>Push is off for this app in your phone&apos;s settings.</Text>
            <Pressable accessibilityRole="button" onPress={() => void Linking.openSettings()}>
              <Text style={styles.link}>Open settings</Text>
            </Pressable>
          </View>
        ) : null}
        {!banners.showEmail ? <Text style={styles.muted}>{EMAIL_UNAVAILABLE_TEXT}</Text> : null}
        {groupPreferences(view.types).map(({ group, types }) => (
          <View key={group} style={styles.group}>
            <Text style={styles.groupLabel}>{group}</Text>
            <View style={styles.card}>
              {types.map((pref, index) => {
                const marks = preferenceMarks(pref, view, pushPermission);
                return (
                  <Pressable
                    key={pref.type}
                    accessibilityRole="button"
                    accessibilityLabel={`${pref.label}. Push ${marks.push}, inbox ${marks.inbox}, email ${marks.email}`}
                    onPress={() => open(pref.type)}
                    style={({ pressed }) => [styles.row, index > 0 && styles.rowBorder, pressed && styles.pressed]}
                  >
                    <Text style={styles.rowLabel} numberOfLines={2}>
                      {pref.label}
                    </Text>
                    <View style={styles.marks}>
                      <MarkDot icon="push" mark={marks.push} />
                      <MarkDot icon="inbox" mark={marks.inbox} />
                      <MarkDot icon="email" mark={marks.email} />
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))}
      </ScrollView>

      <BottomSheetModal ref={sheet} backdropComponent={backdrop} onChange={(index) => index < 0 && setOpenType(null)}>
        <BottomSheetView style={[styles.sheet, { paddingBottom: insets.bottom + 24 }]}>
          {current ? (
            <>
              <Text style={styles.sheetPos}>{position?.label}</Text>
              <Text style={styles.sheetTitle}>{current.label}</Text>
              {current.example ? (
                <View style={styles.preview}>
                  <Text style={styles.previewTitle}>{current.example.title}</Text>
                  <Text style={styles.previewBody}>{current.example.message}</Text>
                </View>
              ) : null}
              {banners.showPush ? (
                <SwitchRow
                  label="Push"
                  value={current.push.value}
                  onChange={(push) => apply([{ type: current.type, push }])}
                />
              ) : null}
              <SwitchRow
                label="Inbox"
                value={current.bell}
                disabled={bellDisabled(current)}
                note={bellNote(current)}
                onChange={(bell) => apply([{ type: current.type, bell }])}
              />
              {banners.showEmail ? (
                <SwitchRow label="Email" value={current.email} onChange={(email) => apply([{ type: current.type, email }])} />
              ) : null}
              <View style={styles.sheetFoot}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Previous type"
                  disabled={!position?.previous}
                  onPress={() => position?.previous && setOpenType(position.previous)}
                  style={[styles.navBtn, !position?.previous && styles.disabled]}
                >
                  <ChevronLeft size={22} color={NAVY} />
                </Pressable>
                {canGoBackToDefault(current) ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      const { change, undo } = backToDefault(current);
                      apply([change], { title: "Back to default", undo: [undo] });
                    }}
                    style={styles.defaultBtn}
                  >
                    <RotateCcw size={16} color={NAVY} />
                    <Text style={styles.link}>Back to default</Text>
                  </Pressable>
                ) : (
                  <View style={styles.flex} />
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Next type"
                  disabled={!position?.next}
                  onPress={() => position?.next && setOpenType(position.next)}
                  style={[styles.navBtn, !position?.next && styles.disabled]}
                >
                  <ChevronRight size={22} color={NAVY} />
                </Pressable>
              </View>
            </>
          ) : null}
        </BottomSheetView>
      </BottomSheetModal>
    </View>
  );
}

function TitleRow({ onBack, onReset }: { onBack: () => void; onReset?: () => void }) {
  return (
    <View>
      <Pressable accessibilityRole="button" onPress={onBack} style={styles.back} hitSlop={8}>
        <ChevronLeft size={22} color={NAVY} />
        <Text style={styles.backText}>Profile</Text>
      </Pressable>
      <View style={styles.titleRow}>
        <Text accessibilityRole="header" style={styles.title}>
          Repair notifications
        </Text>
        {onReset ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Reset to defaults" onPress={onReset} hitSlop={8}>
            <Text style={styles.link}>Reset</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

type IconKey = "push" | "inbox" | "email";
const ICONS = { push: Smartphone, inbox: Bell, email: Mail };

function Legend({ icon, label }: { icon: IconKey; label: string }) {
  const Icon = ICONS[icon];
  return (
    <View style={styles.legendItem}>
      <Icon size={14} color="#475569" />
      <Text style={styles.legendText}>{label}</Text>
    </View>
  );
}

/** Soft tint when on, faint when off, amber for a push the phone blocks. */
function MarkDot({ icon, mark }: { icon: IconKey; mark: Mark }) {
  if (mark === "hidden") return null;
  const Icon = ICONS[icon];
  const tone = mark === "on" ? styles.markOn : mark === "blocked" ? styles.markBlocked : styles.markOff;
  const color = mark === "on" ? NAVY : mark === "blocked" ? "#92400e" : "#cbd5e1";
  return (
    <View style={[styles.mark, tone]}>
      <Icon size={14} color={color} />
    </View>
  );
}

function SwitchRow({
  label,
  value,
  disabled,
  note,
  onChange,
}: {
  label: string;
  value: boolean;
  disabled?: boolean;
  note?: string | null;
  onChange: (value: boolean) => void;
}) {
  return (
    <View style={styles.switchRow}>
      <View style={styles.flex}>
        <Text style={styles.switchLabel}>{label}</Text>
        {note ? <Text style={styles.note}>{note}</Text> : null}
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        trackColor={{ true: NAVY, false: "#cbd5e1" }}
        thumbColor="#ffffff"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#f1f5f9" },
  flex: { flex: 1 },
  back: { flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: 12, paddingTop: 12, minHeight: 44 },
  backText: { fontSize: 16, color: NAVY, fontWeight: "600" },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 20, paddingBottom: 8 },
  title: { flex: 1, fontSize: 28, fontWeight: "700", letterSpacing: -0.6, color: "#0f172a" },
  content: { paddingHorizontal: 16, paddingBottom: 32, gap: 14 },
  legend: { flexDirection: "row", gap: 16, paddingHorizontal: 4 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 4 },
  legendText: { fontSize: 13, color: "#475569" },
  banner: { backgroundColor: "#fef3c7", borderRadius: 12, padding: 12, gap: 6 },
  bannerText: { color: "#7a4a00", fontSize: 14 },
  group: { gap: 6 },
  groupLabel: { fontSize: 13, fontWeight: "700", color: "#475569", textTransform: "uppercase", letterSpacing: 0.4, paddingHorizontal: 4 },
  card: { backgroundColor: "#ffffff", borderRadius: 14, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, minHeight: 56 },
  rowBorder: { borderTopWidth: 1, borderTopColor: "#eef0f5" },
  pressed: { backgroundColor: "#f8fafc" },
  rowLabel: { flex: 1, fontSize: 15, color: "#0f172a" },
  marks: { flexDirection: "row", gap: 6 },
  mark: { width: 28, height: 28, borderRadius: 999, alignItems: "center", justifyContent: "center" },
  markOn: { backgroundColor: "#e3e6f3" },
  markOff: { backgroundColor: "#f8fafc" },
  markBlocked: { backgroundColor: "#fef3c7" },
  sheet: { paddingHorizontal: 20, paddingBottom: 28, gap: 12 },
  sheetPos: { fontSize: 13, color: "#64748b" },
  sheetTitle: { fontSize: 20, fontWeight: "700", color: "#0f172a" },
  preview: { backgroundColor: "#f1f5f9", borderRadius: 12, padding: 12, gap: 2 },
  previewTitle: { fontSize: 14, fontWeight: "700", color: "#0f172a" },
  previewBody: { fontSize: 14, color: "#334155" },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
  switchLabel: { fontSize: 16, color: "#0f172a" },
  note: { fontSize: 12, color: "#64748b", marginTop: 2 },
  sheetFoot: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 12 },
  navBtn: { width: 44, height: 44, borderRadius: 999, alignItems: "center", justifyContent: "center", backgroundColor: "#eef0f6" },
  disabled: { opacity: 0.4 },
  defaultBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 44 },
  link: { color: NAVY, fontWeight: "700", fontSize: 15 },
  muted: { color: "#64748b", paddingHorizontal: 20 },
  error: { color: "#a32121", flex: 1 },
  retryLine: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 20 },
});

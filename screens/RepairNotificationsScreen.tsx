import { useCallback, useEffect, useRef, useState } from "react";
import { Image, Linking, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { Bell, BellOff, ChevronLeft, ChevronRight, CloudOff, Ellipsis, Mail, RotateCcw, Smartphone, TriangleAlert } from "lucide-react-native";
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
import { useNetOffline } from "../services/useNetOffline";
import { Button, IconButton, SkeletonRows } from "../vrms/ui/primitives";
import { Sheet, type SheetHandle } from "../vrms/ui/Sheet";
import { radius, ui } from "../vrms/ui/tokens";
import { notify } from "../components/notify";

// VRMS spec 0035 child 0002, AC-33 and AC-34 (N2b): Repair notifications. The types by the
// server's groups with three marks each; a tap opens the type's sheet with its push preview,
// the switches, previous and next, and Back to default. Reset to defaults sits in the … menu.

const appIcon = require("../assets/splash-icon.png");

type Props = { source: VrmsPreferencesSource; onBack: () => void };

export function RepairNotificationsScreen({ source, onBack }: Props) {
  const { view, pushPermission, save, error, refresh } = source;
  const insets = useSafeAreaInsets();
  const offline = useNetOffline();
  const sheet = useRef<SheetHandle>(null);
  const menu = useRef<SheetHandle>(null);
  const [openType, setOpenType] = useState<string | null>(null);

  // A switch saves at once; a failed save is put back with a toast and Retry
  const retry = useRef<(changes: PreferenceReset[], done?: { title: string; undo: PreferenceReset[] }) => void>(() => undefined);
  const apply = useCallback(
    (changes: PreferenceReset[], done?: { title: string; undo: PreferenceReset[] }) => {
      if (offline) {
        hapticWarning();
        notify({ kind: "refused", title: "Changes need a connection" });
        return;
      }
      save(changes)
        .then(() => {
          if (done) notify({ kind: "ok", title: done.title, action: { label: "Undo", onPress: () => void save(done.undo).catch(() => undefined) } });
        })
        .catch(() => {
          hapticWarning();
          notify({ kind: "err", title: "Couldn't save. Try again.", action: { label: "Retry", onPress: () => retry.current(changes, done) } });
        });
    },
    [save, offline],
  );
  useEffect(() => {
    retry.current = apply;
  }, [apply]);

  const open = (type: string) => {
    setOpenType(type);
    sheet.current?.open();
  };

  if (!view) {
    return (
      <View style={[styles.screen, { paddingTop: insets.top }]}>
        <TitleRow onBack={onBack} />
        {error ? (
          <View style={styles.failed}>
            <View style={styles.failedWell}>
              <TriangleAlert size={24} color={ui.lateFg} />
            </View>
            <Text accessibilityRole="alert" style={styles.failedText}>Couldn&apos;t load your notification settings</Text>
            <Button label="Retry" tone="line" onPress={() => void refresh()} style={styles.failedButton} />
          </View>
        ) : (
          <View style={styles.loading}>
            <SkeletonRows count={6} />
          </View>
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
      <TitleRow onBack={onBack} onMenu={() => menu.current?.open()} />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}>
        {offline ? (
          <View style={styles.offline}>
            <CloudOff size={17} color="#ffffff" />
            <Text style={styles.offlineText}>You&apos;re offline. Changes need a connection.</Text>
          </View>
        ) : null}
        <View style={styles.legend}>
          {banners.showPush ? <Legend icon="push" label="Push" /> : null}
          <Legend icon="inbox" label="Inbox" />
          {banners.showEmail ? <Legend icon="email" label="Email" /> : null}
        </View>
        {banners.pushBlocked ? (
          <View style={styles.banner}>
            <BellOff size={20} color={ui.soonFg} />
            <View style={styles.flex}>
              <Text style={styles.bannerTitle}>Push is off for this app</Text>
              <Text style={styles.bannerText}>Turn it on in your phone&apos;s settings to get these on this phone.</Text>
              <Pressable accessibilityRole="button" onPress={() => void Linking.openSettings()} hitSlop={4} style={styles.bannerButton}>
                <Text style={styles.bannerButtonText}>Open settings</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
        {!banners.showEmail ? <Text style={styles.muted}>{EMAIL_UNAVAILABLE_TEXT}</Text> : null}
        {groupPreferences(view.types).map(({ group, types }) => (
          <View key={group}>
            <Text accessibilityRole="header" style={styles.groupLabel}>{group}</Text>
            <View style={styles.card}>
              {types.map((pref, index) => {
                const marks = preferenceMarks(pref, view, pushPermission);
                return (
                  <Pressable
                    key={pref.type}
                    accessibilityRole="button"
                    accessibilityLabel={`${pref.label}. Push ${marks.push}, inbox ${marks.inbox}, email ${marks.email}`}
                    onPress={() => open(pref.type)}
                    style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                  >
                    {index > 0 ? <View style={styles.rowLine} /> : null}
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

      <Sheet ref={menu}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !reset.changes.length }}
          disabled={!reset.changes.length}
          onPress={() => {
            menu.current?.close();
            apply(reset.changes, { title: "Back to the defaults", undo: reset.undo });
          }}
          style={({ pressed }) => [styles.menuItem, pressed && styles.pressed, !reset.changes.length && styles.dimmed]}
        >
          <RotateCcw size={20} color={ui.inkSoft} />
          <View style={styles.flex}>
            <Text style={styles.menuTitle}>Reset to defaults</Text>
            <Text style={styles.note}>{reset.changes.length ? "Puts every switch back the way an Admin set it" : "Nothing changed yet"}</Text>
          </View>
        </Pressable>
      </Sheet>

      <Sheet ref={sheet} onClosed={() => setOpenType(null)}>
        {current ? (
          <>
            <View style={styles.sheetHead}>
              <Text style={styles.sheetPos}>{position?.label}</Text>
              <StepButton icon="previous" onPress={position?.previous ? () => setOpenType(position.previous) : undefined} />
              <StepButton icon="next" onPress={position?.next ? () => setOpenType(position.next) : undefined} />
            </View>
            <Text accessibilityRole="header" style={styles.sheetTitle}>{current.label}</Text>
            {current.example ? (
              <View style={styles.preview}>
                <Image source={appIcon} style={styles.previewIcon} />
                <View style={styles.flex}>
                  <View style={styles.previewHead}>
                    <Text style={styles.previewApp}>WeLinc · Repairs</Text>
                    <Text style={styles.previewNow}>now</Text>
                  </View>
                  <Text style={styles.previewTitle}>{current.example.title}</Text>
                  <Text style={styles.previewBody}>{current.example.message}</Text>
                </View>
              </View>
            ) : null}
            {banners.showPush ? (
              <SwitchRow
                label="Push"
                value={current.push.value}
                disabled={banners.pushBlocked}
                note={banners.pushBlocked ? "Off in your phone's settings" : null}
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
            {canGoBackToDefault(current) ? (
              <View style={styles.changed}>
                <Text style={styles.changedText}>Changed from the default</Text>
                <Pressable
                  accessibilityRole="button"
                  hitSlop={6}
                  onPress={() => {
                    const { change, undo } = backToDefault(current);
                    apply([change], { title: "Back to default", undo: [undo] });
                  }}
                  style={styles.defaultBtn}
                >
                  <RotateCcw size={16} color={ui.mutedStrong} />
                  <Text style={styles.defaultText}>Back to default</Text>
                </Pressable>
              </View>
            ) : null}
            <Button label="Done" tone="soft" onPress={() => sheet.current?.close()} />
          </>
        ) : null}
      </Sheet>
    </View>
  );
}

function StepButton({ icon, onPress }: { icon: "previous" | "next"; onPress?: () => void }) {
  const Icon = icon === "previous" ? ChevronLeft : ChevronRight;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={icon === "previous" ? "Previous type" : "Next type"}
      accessibilityState={{ disabled: !onPress }}
      disabled={!onPress}
      onPress={onPress}
      hitSlop={2}
      style={[styles.navBtn, !onPress && styles.dimmed]}
    >
      <Icon size={20} color={ui.navy} />
    </Pressable>
  );
}

function TitleRow({ onBack, onMenu }: { onBack: () => void; onMenu?: () => void }) {
  return (
    <View>
      <View style={styles.topBar}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to Profile" onPress={onBack} style={styles.back} hitSlop={8}>
          <ChevronLeft size={24} color={ui.navy} />
          <Text style={styles.backText}>Profile</Text>
        </Pressable>
        {onMenu ? <IconButton icon={Ellipsis} label="More" tone="plain" onPress={onMenu} /> : null}
      </View>
      <Text accessibilityRole="header" style={styles.title}>
        Repair notifications
      </Text>
    </View>
  );
}

type IconKey = "push" | "inbox" | "email";
const ICONS = { push: Smartphone, inbox: Bell, email: Mail };

function Legend({ icon, label }: { icon: IconKey; label: string }) {
  const Icon = ICONS[icon];
  return (
    <View style={styles.legendItem}>
      <Icon size={15} color={ui.mutedStrong} />
      <Text style={styles.legendText}>{label}</Text>
    </View>
  );
}

/** Soft tint when on, faint when off, amber for a push the phone blocks. */
function MarkDot({ icon, mark }: { icon: IconKey; mark: Mark }) {
  if (mark === "hidden") return null;
  const Icon = ICONS[icon];
  const tone = mark === "on" ? styles.markOn : mark === "blocked" ? styles.markBlocked : styles.markOff;
  const color = mark === "on" ? ui.navy : mark === "blocked" ? ui.soonFg : "#b4bccb";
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
        trackColor={{ true: ui.navy, false: "#cbd5e1" }}
        thumbColor="#ffffff"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: ui.page },
  flex: { flex: 1, minWidth: 0 },
  dimmed: { opacity: 0.4 },
  topBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 56, paddingHorizontal: 8 },
  back: { flexDirection: "row", alignItems: "center", gap: 2, minHeight: 48 },
  backText: { fontSize: 16, color: ui.navy, fontWeight: "600" },
  title: { fontSize: 28, fontWeight: "700", letterSpacing: -0.6, color: ui.ink, paddingHorizontal: 20, paddingBottom: 8 },
  loading: { marginTop: 12 },
  content: { paddingHorizontal: 16 },
  offline: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: ui.navyDeep, borderRadius: radius.field, paddingVertical: 10, paddingHorizontal: 14, marginBottom: 12 },
  offlineText: { flex: 1, minWidth: 0, color: "#ffffff", fontSize: 14, fontWeight: "500" },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: 14, paddingHorizontal: 4 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 4 },
  legendText: { fontSize: 13, color: ui.mutedStrong },
  banner: { flexDirection: "row", gap: 12, backgroundColor: "#fff8e1", borderWidth: 1, borderColor: ui.backRing, borderRadius: 16, padding: 14, marginTop: 12 },
  bannerTitle: { color: ui.soonFg, fontSize: 15, fontWeight: "700" },
  bannerText: { color: ui.soonFg, fontSize: 14, marginTop: 2 },
  bannerButton: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center", paddingHorizontal: 14, paddingVertical: 8, marginTop: 10, borderRadius: 12, borderWidth: 1, borderColor: "#e0c46a", backgroundColor: ui.card },
  bannerButtonText: { fontSize: 14, fontWeight: "600", color: ui.soonFg },
  groupLabel: { fontSize: 15, fontWeight: "600", color: ui.ink, paddingHorizontal: 4, paddingTop: 18, paddingBottom: 8 },
  card: { backgroundColor: ui.card, borderRadius: radius.card, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 10, minHeight: 60 },
  rowLine: { position: "absolute", top: 0, left: 16, right: 0, height: 1, backgroundColor: ui.hairline },
  pressed: { backgroundColor: ui.softPress },
  rowLabel: { flex: 1, minWidth: 0, fontSize: 15, color: ui.ink },
  marks: { flexDirection: "row", gap: 6 },
  mark: { width: 28, height: 28, borderRadius: 999, alignItems: "center", justifyContent: "center" },
  markOn: { backgroundColor: ui.navyTint },
  markOff: { backgroundColor: "transparent" },
  markBlocked: { backgroundColor: ui.soonBg },
  menuItem: { flexDirection: "row", alignItems: "center", gap: 14, minHeight: 60, paddingVertical: 10, borderRadius: radius.field },
  menuTitle: { fontSize: 16, fontWeight: "600", color: ui.ink },
  sheetHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  sheetPos: { flex: 1, minWidth: 0, fontSize: 13, fontWeight: "500", color: ui.mutedStrong },
  sheetTitle: { fontSize: 19, fontWeight: "700", color: ui.ink },
  preview: { flexDirection: "row", gap: 12, backgroundColor: ui.soft, borderRadius: 18, paddingVertical: 12, paddingHorizontal: 14 },
  previewIcon: { width: 36, height: 36, borderRadius: 9, backgroundColor: ui.navyDeep },
  previewHead: { flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap", gap: 8 },
  previewApp: { fontSize: 12, fontWeight: "600", color: ui.mutedStrong },
  previewNow: { fontSize: 12, color: ui.mutedStrong },
  previewTitle: { fontSize: 14, fontWeight: "700", color: ui.ink },
  previewBody: { fontSize: 14, lineHeight: 19, color: ui.inkSoft },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
  switchLabel: { fontSize: 16, color: ui.ink },
  note: { fontSize: 13, color: ui.muted, marginTop: 2 },
  navBtn: { width: 44, height: 44, borderRadius: 999, alignItems: "center", justifyContent: "center", backgroundColor: ui.soft },
  changed: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, backgroundColor: ui.softPress, borderRadius: 12, paddingVertical: 6, paddingHorizontal: 12 },
  changedText: { flex: 1, minWidth: 0, fontSize: 14, color: ui.body },
  defaultBtn: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 },
  defaultText: { fontSize: 14, fontWeight: "600", color: ui.navy },
  muted: { color: ui.muted, paddingHorizontal: 4, marginTop: 8 },
  failed: { alignItems: "center", gap: 12, paddingHorizontal: 32, paddingTop: 56 },
  failedWell: { width: 56, height: 56, borderRadius: 28, backgroundColor: ui.lateBg, alignItems: "center", justifyContent: "center" },
  failedText: { fontSize: 16, fontWeight: "600", color: ui.ink, textAlign: "center" },
  failedButton: { minHeight: 48, paddingHorizontal: 24 },
});

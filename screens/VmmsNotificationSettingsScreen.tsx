import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bell, BellOff, ChevronLeft, ChevronRight, CloudOff, Ellipsis, Mail, RotateCcw, Smartphone, TriangleAlert } from "lucide-react-native";
import { Linking, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import * as Notifications from "expo-notifications";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { notify } from "../components/notify";
import { useNetOffline } from "../services/useNetOffline";
import {
  getVmmsNotificationPreferences,
  updateVmmsNotificationPreferences,
  type OptionalNotificationPreferenceKey,
  type VmmsNotificationPreferences,
} from "../services/NotificationService";
import { registerVmmsPushDevice } from "../services/vmmsPushDevice";
import { vmmsMobileNotificationEvents, type VmmsMobileRole, type VmmsMobileNotificationEvent } from "../services/vmmsNotificationSettings";
import { Button, IconButton, SkeletonRows } from "../vrms/ui/primitives";
import { Sheet, type SheetHandle } from "../vrms/ui/Sheet";
import { radius, ui } from "../vrms/ui/tokens";

type Props = { role: VmmsMobileRole; onBack: () => void };
type Channel = "push" | "inbox" | "email";
type PushAccess = "checking" | "granted" | "ask" | "blocked";

const CHANNELS = { push: Smartphone, inbox: Bell, email: Mail };

export function VmmsNotificationSettingsScreen({ role, onBack }: Props) {
  const insets = useSafeAreaInsets();
  const offline = useNetOffline();
  const sheet = useRef<SheetHandle>(null);
  const menu = useRef<SheetHandle>(null);
  const [preferences, setPreferences] = useState<VmmsNotificationPreferences | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pushAccess, setPushAccess] = useState<PushAccess>("checking");
  const [saving, setSaving] = useState(false);
  const [enablingPush, setEnablingPush] = useState(false);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [openEventId, setOpenEventId] = useState<string | null>(null);
  const events = useMemo(() => vmmsMobileNotificationEvents(role), [role]);
  const currentEvent = events.find((event) => event.id === openEventId);
  const currentEventIndex = currentEvent ? events.findIndex((event) => event.id === currentEvent.id) : -1;
  const currentEventValues = currentEvent?.preference ? preferences?.optional[currentEvent.preference] : null;
  const currentEventHasCustomPreferences = Boolean(currentEventValues?.email || currentEventValues?.push);
  const groups = [...new Set(events.map((event) => event.group))];
  const resettableEvents = events.filter((event) => event.preference && event.emailKey && event.pushKey);
  const hasCustomPreferences = resettableEvents.some((event) => {
    const values = event.preference ? preferences?.optional[event.preference] : null;
    return values?.email || values?.push;
  });
  const showPushChannel = preferences?.delivery.pushDeviceRegistered ?? false;
  const showEmailChannel = preferences?.delivery.emailAvailable ?? false;

  const readPushAccess = useCallback(async (): Promise<PushAccess> => {
    try {
      const permission = await Notifications.getPermissionsAsync();
      return permission.granted ? "granted" : permission.canAskAgain ? "ask" : "blocked";
    } catch {
      return "ask";
    }
  }, []);

  useEffect(() => {
    let active = true;
    void getVmmsNotificationPreferences()
      .then((result) => { if (active) setPreferences(result); })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "Couldn't load VMMMS notification settings."); })
      .finally(() => { if (active) setLoading(false); });
    void readPushAccess().then((access) => { if (active) setPushAccess(access); });
    return () => { active = false; };
  }, [readPushAccess, reloadVersion]);

  const update = async (key: OptionalNotificationPreferenceKey, enabled: boolean) => {
    if (offline) {
      notify({ kind: "refused", title: "Changes need a connection" });
      return;
    }
    const previous = preferences;
    const preference = key.startsWith("odometerReminder")
      ? "odometerReminder"
      : key.startsWith("scheduledReport")
        ? "scheduledReport"
        : "systemAnnouncement";
    const channel = key.endsWith("Email") ? "email" : "push";
    if (previous) {
      setPreferences({
        ...previous,
        optional: {
          ...previous.optional,
          [preference]: { ...previous.optional[preference], [channel]: enabled },
        },
      });
    }
    setSaving(true);
    try {
      setPreferences(await updateVmmsNotificationPreferences({ [key]: enabled }));
    } catch {
      if (previous) setPreferences(previous);
      notify({ kind: "err", title: "Couldn't save. Try again.", action: { label: "Retry", onPress: () => void update(key, enabled) } });
    } finally {
      setSaving(false);
    }
  };

  const resetEventPreferences = async (event: VmmsMobileNotificationEvent) => {
    if (!event.preference || !event.emailKey || !event.pushKey || !preferences || offline || saving) return;
    const previous = preferences;
    const undo = {
      [event.emailKey]: previous.optional[event.preference].email,
      [event.pushKey]: previous.optional[event.preference].push,
    };
    const defaults = { [event.emailKey]: false, [event.pushKey]: false };
    setPreferences({
      ...previous,
      optional: { ...previous.optional, [event.preference]: { email: false, push: false } },
    });
    setSaving(true);
    try {
      setPreferences(await updateVmmsNotificationPreferences(defaults));
      notify({ kind: "ok", title: "Back to the default", action: { label: "Undo", onPress: () => void updateVmmsNotificationPreferences(undo).then(setPreferences).catch(() => notify({ kind: "err", title: "Couldn't restore settings. Try again." })) } });
    } catch {
      setPreferences(previous);
      notify({ kind: "err", title: "Couldn't reset this alert. Try again." });
    } finally {
      setSaving(false);
    }
  };

  const resetPreferences = async () => {
    if (offline || saving || !hasCustomPreferences) return;
    const defaults: Partial<Record<OptionalNotificationPreferenceKey, boolean>> = {};
    const previous: Partial<Record<OptionalNotificationPreferenceKey, boolean>> = {};
    for (const event of resettableEvents) {
      const values = event.preference ? preferences?.optional[event.preference] : null;
      if (event.emailKey) {
        defaults[event.emailKey] = false;
        previous[event.emailKey] = values?.email ?? false;
      }
      if (event.pushKey) {
        defaults[event.pushKey] = false;
        previous[event.pushKey] = values?.push ?? false;
      }
    }
    setSaving(true);
    try {
      setPreferences(await updateVmmsNotificationPreferences(defaults));
      notify({ kind: "ok", title: "Notification settings reset", action: { label: "Undo", onPress: () => void updateVmmsNotificationPreferences(previous).then(setPreferences).catch(() => notify({ kind: "err", title: "Couldn't restore settings. Try again." })) } });
    } catch {
      notify({ kind: "err", title: "Couldn't reset settings. Try again." });
    } finally {
      setSaving(false);
    }
  };

  const enablePush = async () => {
    if (offline) {
      notify({ kind: "refused", title: "Enabling push needs a connection" });
      return;
    }
    setEnablingPush(true);
    try {
      await registerVmmsPushDevice();
      setPreferences(await getVmmsNotificationPreferences());
      setPushAccess(await readPushAccess());
      notify({ kind: "ok", title: "Push settings updated" });
    } catch {
      setPushAccess(await readPushAccess());
      notify({ kind: "err", title: "Couldn't enable push. Try again." });
    } finally {
      setEnablingPush(false);
    }
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.topBar}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to Profile" onPress={onBack} style={styles.back}>
          <ChevronLeft size={24} color={ui.navy} />
          <Text style={styles.backText}>Profile</Text>
        </Pressable>
        {!loading && !error ? <IconButton icon={Ellipsis} label="More" tone="plain" onPress={() => menu.current?.open()} /> : null}
      </View>
      <Text accessibilityRole="header" style={styles.title}>Notification settings</Text>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}>
        {offline ? (
          <View style={styles.offline}>
            <CloudOff size={17} color="#ffffff" />
            <Text style={styles.offlineText}>You&apos;re offline. Changes need a connection.</Text>
          </View>
        ) : null}
        <View style={styles.legend}>
          {showPushChannel ? <Legend channel="push" /> : null}
          <Legend channel="inbox" />
          {showEmailChannel ? <Legend channel="email" /> : null}
          {events.some((event) => event.delivery === "inApp") ? <Text style={styles.legendText}>— Inbox only</Text> : null}
        </View>
        {showEmailChannel || loading || error ? null : <Text style={styles.muted}>Email controls are unavailable until VMMMS email delivery is configured. Inbox notifications remain available.</Text>}
        {pushAccess === "blocked" && showPushChannel ? (
          <View style={styles.banner}>
            <BellOff size={20} color={ui.soonFg} />
            <View style={styles.flex}>
              <Text style={styles.bannerTitle}>Push is off for this app</Text>
              <Text style={styles.bannerText}>Turn it on in your phone&apos;s settings to receive push alerts on this device.</Text>
              <Pressable accessibilityRole="button" onPress={() => void Linking.openSettings()} style={styles.bannerButton}>
                <Text style={styles.bannerButtonText}>Open settings</Text>
              </Pressable>
            </View>
          </View>
        ) : pushAccess === "ask" && !showPushChannel ? (
          <View style={styles.banner}>
            <Smartphone size={20} color={ui.navy} />
            <View style={styles.flex}>
              <Text style={styles.bannerTitle}>Enable push on this device</Text>
              <Text style={styles.bannerText}>Required push alerts still depend on your phone allowing notifications.</Text>
              <Pressable accessibilityRole="button" disabled={enablingPush || offline} onPress={() => void enablePush()} style={[styles.bannerButton, (enablingPush || offline) && styles.dimmed]}>
                <Text style={styles.bannerButtonText}>{enablingPush ? "Enabling..." : "Enable push"}</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {loading ? <SkeletonRows count={5} /> : null}
        {!loading && error ? (
          <View style={styles.failed}>
            <View style={styles.failedWell}><TriangleAlert size={24} color={ui.lateFg} /></View>
            <Text accessibilityRole="alert" style={styles.failedText}>Couldn&apos;t load your notification settings</Text>
            <Text style={styles.failedDetail}>Check your connection and try again.</Text>
            <Button label="Retry" tone="line" onPress={() => { setError(null); setLoading(true); setReloadVersion((value) => value + 1); }} style={styles.failedButton} />
          </View>
        ) : null}
        {!loading && !error ? groups.map((group) => (
          <View key={group}>
            <Text accessibilityRole="header" style={styles.groupLabel}>{group}</Text>
            <View style={styles.card}>
              {events.filter((event) => event.group === group).map((event, index) => (
                <Pressable
                  key={event.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${event.label}. ${event.required ? "Required" : "Optional"}.${showPushChannel ? ` Push ${channelValue(event, "push", preferences, pushAccess)}.` : ""} Inbox always on.${showEmailChannel ? ` Email ${channelValue(event, "email", preferences, pushAccess)}.` : ""} Open settings.`}
                  onPress={() => { setOpenEventId(event.id); sheet.current?.open(); }}
                  style={({ pressed }) => [styles.eventRow, pressed && styles.pressed]}
                >
                  {index ? <View style={styles.rowLine} /> : null}
                  <View style={styles.flex}>
                    <Text style={styles.eventLabel}>{event.label}</Text>
                  </View>
                  <View style={styles.marks}>
                    {showPushChannel ? <MarkDot channel="push" value={channelMark(event, "push", preferences, pushAccess)} /> : null}
                    <MarkDot channel="inbox" value="on" />
                    {showEmailChannel ? <MarkDot channel="email" value={channelMark(event, "email", preferences, pushAccess)} /> : null}
                  </View>
                </Pressable>
              ))}
            </View>
          </View>
        )) : null}
        {!loading && !error ? <Text style={styles.footnote}>Alert recipients are determined by the event and work-order assignment. Settings here affect this VMMMS account only.</Text> : null}
      </ScrollView>

      <Sheet ref={menu}>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: saving || offline || !hasCustomPreferences }} disabled={saving || offline || !hasCustomPreferences} onPress={() => { menu.current?.close(); void resetPreferences(); }} style={({ pressed }) => [styles.menuItem, pressed && styles.pressed, (saving || offline || !hasCustomPreferences) && styles.dimmed]}>
          <RotateCcw size={20} color={ui.inkSoft} />
          <View style={styles.flex}>
            <Text style={styles.menuTitle}>Reset to defaults</Text>
            <Text style={styles.menuNote}>{hasCustomPreferences ? "Restore optional alerts to their defaults" : "Nothing changed yet"}</Text>
          </View>
        </Pressable>
      </Sheet>

      <Sheet ref={sheet} onClosed={() => setOpenEventId(null)}>
        {currentEvent ? (
          <>
            <View style={styles.sheetHeading}>
              <Text style={styles.sheetPosition}>{currentEventIndex + 1} of {events.length}</Text>
              <StepButton icon="previous" onPress={currentEventIndex > 0 ? () => setOpenEventId(events[currentEventIndex - 1].id) : undefined} />
              <StepButton icon="next" onPress={currentEventIndex < events.length - 1 ? () => setOpenEventId(events[currentEventIndex + 1].id) : undefined} />
            </View>
            <View style={styles.sheetTitleRow}>
              <Text accessibilityRole="header" style={styles.sheetTitle}>{currentEvent.label}</Text>
              <Text style={[styles.policyTag, currentEvent.required ? styles.requiredTag : styles.optionalTag]}>{currentEvent.required ? "Required" : "Optional"}</Text>
            </View>
            <Text style={styles.sheetDescription}>{currentEvent.description}</Text>
            <Text style={styles.sheetNote}>{currentEvent.required ? currentEvent.delivery === "inApp" ? "Inbox alerts are always on. This update is delivered in the inbox only." : "These channels are required by VMMMS and cannot be turned off." : "Choose which channels you want for this alert."}</Text>
            {showPushChannel ? <PreferenceSwitch label="Push" channel="push" event={currentEvent} preferences={preferences} pushAccess={pushAccess} disabled={currentEvent.required || !preferences || saving || offline} onChange={(enabled) => currentEvent.pushKey && void update(currentEvent.pushKey, enabled)} /> : null}
            <PreferenceSwitch label="Inbox" channel="inbox" event={currentEvent} preferences={preferences} pushAccess={pushAccess} disabled value onChange={() => undefined} note="Always on" />
            {showEmailChannel ? <PreferenceSwitch label="Email" channel="email" event={currentEvent} preferences={preferences} pushAccess={pushAccess} disabled={currentEvent.required || !preferences || saving || offline} onChange={(enabled) => currentEvent.emailKey && void update(currentEvent.emailKey, enabled)} /> : null}
            {currentEventHasCustomPreferences && currentEvent.preference ? (
              <View style={styles.changed}>
                <Text style={styles.changedText}>Changed from the default</Text>
                <Pressable accessibilityRole="button" disabled={saving || offline} onPress={() => void resetEventPreferences(currentEvent)} style={styles.defaultButton}>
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
      accessibilityLabel={icon === "previous" ? "Previous notification type" : "Next notification type"}
      accessibilityState={{ disabled: !onPress }}
      disabled={!onPress}
      onPress={onPress}
      style={[styles.navButton, !onPress && styles.dimmed]}
    >
      <Icon size={20} color={ui.navy} />
    </Pressable>
  );
}

function channelValue(event: VmmsMobileNotificationEvent, channel: "push" | "email", preferences: VmmsNotificationPreferences | null, pushAccess: PushAccess) {
  if (event.required) {
    if (event.delivery === "inApp") return "in-app only";
    return channel === "push" && pushAccess === "blocked" ? "blocked on device" : "on";
  }
  const key = event.preference;
  if (!key || !preferences) return "unknown";
  const enabled = preferences.optional[key][channel];
  return channel === "push" && enabled && pushAccess === "blocked" ? "blocked on device" : enabled ? "on" : "off";
}

function channelMark(event: VmmsMobileNotificationEvent, channel: "push" | "email", preferences: VmmsNotificationPreferences | null, pushAccess: PushAccess): Mark {
  const value = channelValue(event, channel, preferences, pushAccess);
  return value === "blocked on device" ? "blocked" : value === "unknown" ? "off" : value === "on" ? "on" : value === "in-app only" ? "inApp" : "off";
}

type Mark = "on" | "off" | "blocked" | "inApp";

function Legend({ channel }: { channel: Channel }) {
  const Icon = CHANNELS[channel];
  const label = channel === "inbox" ? "Inbox" : channel === "push" ? "Push" : "Email";
  return <View style={styles.legendItem}><Icon size={15} color={ui.mutedStrong} /><Text style={styles.legendText}>{label}</Text></View>;
}

function MarkDot({ channel, value }: { channel: Channel; value: Mark }) {
  if (value === "inApp") return <View style={styles.mark}><Text style={styles.inAppMark}>—</Text></View>;
  const Icon = CHANNELS[channel];
  const color = value === "on" ? ui.navy : value === "blocked" ? ui.soonFg : "#b4bccb";
  const backgroundColor = value === "on" ? ui.navyTint : value === "blocked" ? ui.soonBg : "transparent";
  return <View style={[styles.mark, { backgroundColor }]}><Icon size={14} color={color} /></View>;
}

function PreferenceSwitch({ label, channel, event, preferences, pushAccess, disabled, value, onChange, note }: {
  label: string;
  channel: Channel;
  event: VmmsMobileNotificationEvent;
  preferences: VmmsNotificationPreferences | null;
  pushAccess: PushAccess;
  disabled?: boolean;
  value?: boolean;
  note?: string;
  onChange: (enabled: boolean) => void;
}) {
  const channelConfigured = event.delivery !== "inApp";
  const enabled = value ?? (event.required ? channelConfigured : (event.preference ? preferences?.optional[event.preference][channel as "email" | "push"] : false)) ?? false;
  const channelNote = note ?? (event.required && event.delivery === "inApp" ? "In-app only" : channel === "push" && pushAccess === "blocked" && enabled ? "Blocked by phone settings" : event.required ? "Always on" : null);
  return (
    <View style={styles.switchRow}>
      <View style={styles.flex}>
        <Text style={styles.switchLabel}>{label}</Text>
        {channelNote ? <Text style={styles.switchNote}>{channelNote}</Text> : null}
      </View>
      <Switch accessibilityLabel={`${label} for ${event.label}`} value={enabled} disabled={disabled} onValueChange={onChange} trackColor={{ true: ui.navy, false: "#cbd5e1" }} thumbColor="#ffffff" />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: ui.page },
  flex: { flex: 1, minWidth: 0 },
  topBar: { height: 52, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 12 },
  back: { flexDirection: "row", alignItems: "center", gap: 2, minHeight: 48, alignSelf: "flex-start" },
  backText: { fontSize: 16, color: ui.navy, fontWeight: "600" },
  title: { fontSize: 27, fontWeight: "700", letterSpacing: -0.5, color: ui.ink, paddingHorizontal: 20, paddingBottom: 12 },
  content: { paddingHorizontal: 16 },
  legend: { flexDirection: "row", gap: 16, paddingHorizontal: 4, paddingBottom: 4 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 5 },
  legendText: { color: ui.mutedStrong, fontSize: 13 },
  muted: { color: ui.mutedStrong, fontSize: 13, lineHeight: 18, paddingHorizontal: 4, paddingTop: 8 },
  offline: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: ui.navyDeep, borderRadius: radius.field, paddingVertical: 10, paddingHorizontal: 14, marginBottom: 12 },
  offlineText: { flex: 1, color: "#ffffff", fontSize: 14, fontWeight: "500" },
  banner: { flexDirection: "row", alignItems: "flex-start", gap: 12, backgroundColor: "#fff8e1", borderWidth: 1, borderColor: ui.backRing, borderRadius: 16, padding: 14, marginTop: 12 },
  bannerTitle: { color: ui.soonFg, fontSize: 15, fontWeight: "700" },
  bannerText: { color: ui.soonFg, fontSize: 14, lineHeight: 19, marginTop: 2 },
  bannerButton: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center", paddingHorizontal: 14, marginTop: 8, borderRadius: 12, borderWidth: 1, borderColor: "#e0c46a", backgroundColor: ui.card },
  bannerButtonText: { color: ui.soonFg, fontSize: 14, fontWeight: "600" },
  groupLabel: { color: ui.ink, fontSize: 15, fontWeight: "600", paddingHorizontal: 4, paddingTop: 18, paddingBottom: 8 },
  card: { backgroundColor: ui.card, borderRadius: radius.card, overflow: "hidden" },
  menuItem: { flexDirection: "row", alignItems: "center", gap: 14, minHeight: 60, paddingVertical: 10, borderRadius: radius.field },
  menuTitle: { color: ui.ink, fontSize: 16, fontWeight: "600" },
  menuNote: { color: ui.muted, fontSize: 12, lineHeight: 17, marginTop: 2 },
  eventRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 60, paddingHorizontal: 14, paddingVertical: 10 },
  rowLine: { position: "absolute", top: 0, left: 14, right: 0, height: 1, backgroundColor: ui.hairline },
  pressed: { backgroundColor: ui.softPress },
  eventLabel: { color: ui.ink, fontSize: 14, fontWeight: "600" },
  marks: { flexDirection: "row", gap: 2 },
  mark: { width: 27, height: 28, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  inAppMark: { color: ui.mutedStrong, fontSize: 14, fontWeight: "600" },
  footnote: { color: ui.muted, fontSize: 12, lineHeight: 17, paddingHorizontal: 4, paddingTop: 14 },
  failed: { alignItems: "center", gap: 10, paddingHorizontal: 24, paddingTop: 40 },
  failedWell: { width: 56, height: 56, borderRadius: 28, backgroundColor: ui.lateBg, alignItems: "center", justifyContent: "center" },
  failedText: { color: ui.ink, fontSize: 16, fontWeight: "600", textAlign: "center" },
  failedDetail: { color: ui.muted, fontSize: 13, textAlign: "center" },
  failedButton: { minHeight: 48, paddingHorizontal: 24 },
  sheetHeading: { flexDirection: "row", alignItems: "center", gap: 10 },
  sheetTitleRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  sheetPosition: { flex: 1, minWidth: 0, color: ui.mutedStrong, fontSize: 13, fontWeight: "500" },
  navButton: { width: 44, height: 44, borderRadius: 999, alignItems: "center", justifyContent: "center", backgroundColor: ui.soft },
  sheetTitle: { flex: 1, color: ui.ink, fontSize: 20, fontWeight: "700" },
  policyTag: { overflow: "hidden", borderRadius: radius.pill, paddingHorizontal: 9, paddingVertical: 4, fontSize: 11, fontWeight: "700" },
  requiredTag: { color: ui.navy, backgroundColor: ui.navyTint },
  optionalTag: { color: ui.body, backgroundColor: ui.soft },
  sheetDescription: { color: ui.inkSoft, fontSize: 14, lineHeight: 20 },
  sheetNote: { color: ui.muted, fontSize: 12, lineHeight: 17 },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52 },
  switchLabel: { color: ui.ink, fontSize: 16 },
  switchNote: { color: ui.muted, fontSize: 12, marginTop: 2 },
  changed: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, backgroundColor: ui.softPress, borderRadius: 12, paddingVertical: 6, paddingHorizontal: 12 },
  changedText: { flex: 1, minWidth: 0, fontSize: 14, color: ui.body },
  defaultButton: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 },
  defaultText: { fontSize: 14, fontWeight: "600", color: ui.navy },
  dimmed: { opacity: 0.45 },
});

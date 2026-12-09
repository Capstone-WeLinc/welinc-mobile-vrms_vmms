import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bell, BellOff, ChevronLeft, CloudOff, Mail, Smartphone, TriangleAlert } from "lucide-react-native";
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
import { Button, SkeletonRows } from "../vrms/ui/primitives";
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
  const groups = [...new Set(events.map((event) => event.group))];

  const readPushAccess = useCallback(async () => {
    try {
      const permission = await Notifications.getPermissionsAsync();
      setPushAccess(permission.granted ? "granted" : permission.canAskAgain ? "ask" : "blocked");
    } catch {
      setPushAccess("ask");
    }
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void getVmmsNotificationPreferences()
      .then((result) => { if (active) setPreferences(result); })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "Couldn't load VMMS notification settings."); })
      .finally(() => { if (active) setLoading(false); });
    void readPushAccess();
    return () => { active = false; };
  }, [readPushAccess, reloadVersion]);

  const update = async (key: OptionalNotificationPreferenceKey, enabled: boolean) => {
    if (offline) {
      notify({ kind: "refused", title: "Changes need a connection" });
      return;
    }
    setSaving(true);
    try {
      setPreferences(await updateVmmsNotificationPreferences({ [key]: enabled }));
    } catch {
      notify({ kind: "err", title: "Couldn't save. Try again.", action: { label: "Retry", onPress: () => void update(key, enabled) } });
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
      await readPushAccess();
      notify({ kind: "ok", title: "Push settings updated" });
    } catch {
      notify({ kind: "err", title: "Couldn't enable push. Try again." });
    } finally {
      setEnablingPush(false);
    }
  };

  const openEvent = (event: VmmsMobileNotificationEvent) => {
    setOpenEventId(event.id);
    sheet.current?.open();
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.topBar}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to Profile" onPress={onBack} style={styles.back}>
          <ChevronLeft size={24} color={ui.navy} />
          <Text style={styles.backText}>Profile</Text>
        </Pressable>
      </View>
      <Text accessibilityRole="header" style={styles.title}>Maintenance notifications</Text>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}>
        {offline ? (
          <View style={styles.offline}>
            <CloudOff size={17} color="#ffffff" />
            <Text style={styles.offlineText}>You&apos;re offline. Changes need a connection.</Text>
          </View>
        ) : null}
        <View style={styles.intro}>
          <Text style={styles.introTitle}>Your notification channels</Text>
          <Text style={styles.introText}>Inbox alerts are always on. Tap an event to review its delivery settings.</Text>
        </View>
        <View style={styles.legend}>
          <Legend channel="push" />
          <Legend channel="inbox" />
          <Legend channel="email" />
        </View>
        {pushAccess === "blocked" ? (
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
        ) : pushAccess === "ask" ? (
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
            <Text style={styles.failedDetail}>{error}</Text>
            <Button label="Retry" tone="line" onPress={() => setReloadVersion((value) => value + 1)} style={styles.failedButton} />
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
                  accessibilityLabel={`${event.label}. ${event.required ? "Required" : "Optional"}. Push ${channelValue(event, "push", preferences, pushAccess)}, inbox always on, email ${channelValue(event, "email", preferences, pushAccess)}. Open settings.`}
                  onPress={() => openEvent(event)}
                  style={({ pressed }) => [styles.eventRow, pressed && styles.pressed]}
                >
                  {index ? <View style={styles.rowLine} /> : null}
                  <View style={styles.flex}>
                    <Text style={styles.eventLabel}>{event.label}</Text>
                    <Text style={styles.eventDescription} numberOfLines={2}>{event.description}</Text>
                  </View>
                  <View style={styles.marks}>
                    <MarkDot channel="push" value={channelMark(event, "push", preferences, pushAccess)} />
                    <MarkDot channel="inbox" value="on" />
                    <MarkDot channel="email" value={channelMark(event, "email", preferences, pushAccess)} />
                  </View>
                </Pressable>
              ))}
            </View>
          </View>
        )) : null}
        {!loading && !error ? <Text style={styles.footnote}>Alert recipients are determined by the event and work-order assignment. Settings here affect this VMMS account only.</Text> : null}
      </ScrollView>

      <Sheet ref={sheet} onClosed={() => setOpenEventId(null)}>
        {currentEvent ? (
          <>
            <View style={styles.sheetHeading}>
              <Text accessibilityRole="header" style={styles.sheetTitle}>{currentEvent.label}</Text>
              <Text style={[styles.policyTag, currentEvent.required ? styles.requiredTag : styles.optionalTag]}>{currentEvent.required ? "Required" : "Optional"}</Text>
            </View>
            <Text style={styles.sheetDescription}>{currentEvent.description}</Text>
            <Text style={styles.sheetNote}>{currentEvent.required ? "These channels are required by VMMS and cannot be turned off." : "Choose which channels you want for this alert."}</Text>
            <PreferenceSwitch label="Push" channel="push" event={currentEvent} preferences={preferences} pushAccess={pushAccess} disabled={currentEvent.required || !preferences || saving || offline} onChange={(enabled) => currentEvent.pushKey && void update(currentEvent.pushKey, enabled)} />
            <PreferenceSwitch label="Inbox" channel="inbox" event={currentEvent} preferences={preferences} pushAccess={pushAccess} disabled value onChange={() => undefined} note="Always on" />
            <PreferenceSwitch label="Email" channel="email" event={currentEvent} preferences={preferences} pushAccess={pushAccess} disabled={currentEvent.required || !preferences || saving || offline} onChange={(enabled) => currentEvent.emailKey && void update(currentEvent.emailKey, enabled)} />
            <Button label="Done" tone="soft" onPress={() => sheet.current?.close()} />
          </>
        ) : null}
      </Sheet>
    </View>
  );
}

function channelValue(event: VmmsMobileNotificationEvent, channel: "push" | "email", preferences: VmmsNotificationPreferences | null, pushAccess: PushAccess) {
  if (event.required) return channel === "push" && pushAccess === "blocked" ? "blocked on device" : "on";
  const key = event.preference;
  if (!key || !preferences) return "unknown";
  const enabled = preferences.optional[key][channel];
  return channel === "push" && enabled && pushAccess === "blocked" ? "blocked on device" : enabled ? "on" : "off";
}

function channelMark(event: VmmsMobileNotificationEvent, channel: "push" | "email", preferences: VmmsNotificationPreferences | null, pushAccess: PushAccess): Mark {
  const value = channelValue(event, channel, preferences, pushAccess);
  return value === "blocked on device" ? "blocked" : value === "unknown" ? "off" : value === "on" ? "on" : "off";
}

type Mark = "on" | "off" | "blocked";

function Legend({ channel }: { channel: Channel }) {
  const Icon = CHANNELS[channel];
  const label = channel === "inbox" ? "Inbox" : channel === "push" ? "Push" : "Email";
  return <View style={styles.legendItem}><Icon size={15} color={ui.mutedStrong} /><Text style={styles.legendText}>{label}</Text></View>;
}

function MarkDot({ channel, value }: { channel: Channel; value: Mark }) {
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
  const enabled = value ?? (event.required || (event.preference ? preferences?.optional[event.preference][channel as "email" | "push"] : false)) ?? false;
  const channelNote = note ?? (channel === "push" && pushAccess === "blocked" && enabled ? "Blocked by phone settings" : event.required ? "Always on" : null);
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
  topBar: { height: 52, justifyContent: "center", paddingHorizontal: 12 },
  back: { flexDirection: "row", alignItems: "center", gap: 2, minHeight: 48, alignSelf: "flex-start" },
  backText: { fontSize: 16, color: ui.navy, fontWeight: "600" },
  title: { fontSize: 27, fontWeight: "700", letterSpacing: -0.5, color: ui.ink, paddingHorizontal: 20, paddingBottom: 12 },
  content: { paddingHorizontal: 16 },
  intro: { paddingHorizontal: 4, paddingBottom: 12 },
  introTitle: { color: ui.ink, fontSize: 16, fontWeight: "700" },
  introText: { color: ui.mutedStrong, fontSize: 14, lineHeight: 20, marginTop: 3 },
  legend: { flexDirection: "row", gap: 16, paddingHorizontal: 4, paddingBottom: 4 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 5 },
  legendText: { color: ui.mutedStrong, fontSize: 13 },
  offline: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: ui.navyDeep, borderRadius: radius.field, paddingVertical: 10, paddingHorizontal: 14, marginBottom: 12 },
  offlineText: { flex: 1, color: "#ffffff", fontSize: 14, fontWeight: "500" },
  banner: { flexDirection: "row", alignItems: "flex-start", gap: 12, backgroundColor: "#fff8e1", borderWidth: 1, borderColor: ui.backRing, borderRadius: 16, padding: 14, marginTop: 12 },
  bannerTitle: { color: ui.soonFg, fontSize: 15, fontWeight: "700" },
  bannerText: { color: ui.soonFg, fontSize: 14, lineHeight: 19, marginTop: 2 },
  bannerButton: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center", paddingHorizontal: 14, marginTop: 8, borderRadius: 12, borderWidth: 1, borderColor: "#e0c46a", backgroundColor: ui.card },
  bannerButtonText: { color: ui.soonFg, fontSize: 14, fontWeight: "600" },
  groupLabel: { color: ui.ink, fontSize: 15, fontWeight: "600", paddingHorizontal: 4, paddingTop: 18, paddingBottom: 8 },
  card: { backgroundColor: ui.card, borderRadius: radius.card, overflow: "hidden" },
  eventRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 74, paddingHorizontal: 14, paddingVertical: 10 },
  rowLine: { position: "absolute", top: 0, left: 14, right: 0, height: 1, backgroundColor: ui.hairline },
  pressed: { backgroundColor: ui.softPress },
  eventLabel: { color: ui.ink, fontSize: 14, fontWeight: "600" },
  eventDescription: { color: ui.mutedStrong, fontSize: 12, lineHeight: 16, marginTop: 2 },
  marks: { flexDirection: "row", gap: 2 },
  mark: { width: 27, height: 28, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  footnote: { color: ui.muted, fontSize: 12, lineHeight: 17, paddingHorizontal: 4, paddingTop: 14 },
  failed: { alignItems: "center", gap: 10, paddingHorizontal: 24, paddingTop: 40 },
  failedWell: { width: 56, height: 56, borderRadius: 28, backgroundColor: ui.lateBg, alignItems: "center", justifyContent: "center" },
  failedText: { color: ui.ink, fontSize: 16, fontWeight: "600", textAlign: "center" },
  failedDetail: { color: ui.muted, fontSize: 13, textAlign: "center" },
  failedButton: { minHeight: 48, paddingHorizontal: 24 },
  sheetHeading: { flexDirection: "row", alignItems: "center", gap: 10 },
  sheetTitle: { flex: 1, color: ui.ink, fontSize: 20, fontWeight: "700" },
  policyTag: { overflow: "hidden", borderRadius: radius.pill, paddingHorizontal: 9, paddingVertical: 4, fontSize: 11, fontWeight: "700" },
  requiredTag: { color: ui.navy, backgroundColor: ui.navyTint },
  optionalTag: { color: ui.body, backgroundColor: ui.soft },
  sheetDescription: { color: ui.inkSoft, fontSize: 14, lineHeight: 20 },
  sheetNote: { color: ui.muted, fontSize: 12, lineHeight: 17 },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52 },
  switchLabel: { color: ui.ink, fontSize: 16 },
  switchNote: { color: ui.muted, fontSize: 12, marginTop: 2 },
  dimmed: { opacity: 0.45 },
});

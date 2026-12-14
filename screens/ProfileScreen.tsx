import { useEffect, useState } from "react";
import { BellRing, ChevronRight, LockKeyhole, LogOut, UserRound, UserRoundX, Wrench, type LucideIcon } from "lucide-react-native";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import type { AuthenticatedUser } from "../services/AuthService";
import { getVmmsNotificationPreferences, type VmmsNotificationPreferences } from "../services/NotificationService";
import { repairsSummary, type VrmsPreferencesSource } from "../services/repairNotifications";
import { vmmsMobileNotificationSummary, type VmmsMobileRole } from "../services/vmmsNotificationSettings";
import { Card, Divider, Row, SectionHead } from "../vrms/ui/primitives";
import { radius, type, ui } from "../vrms/ui/tokens";

// VRMS spec 0035 child 0002, AC-33 (board N2b): who you are, then every setting in one row shape.

type Props = {
  user: AuthenticatedUser;
  /** "Mechanic · Repairs and Maintenance" */
  roleLine: string;
  refreshing: boolean;
  onRefresh: () => void;
  onPersonalDetails: () => void;
  onPassword: () => void;
  /** Delete your own account (password, then a confirm). */
  onDeleteAccount?: () => void;
  /** The Repairs notifications row, for a person who holds VRMS. */
  repairs?: { preferences: Pick<VrmsPreferencesSource, "view" | "error" | "pushPermission">; onOpen: () => void };
  vmmsNotifications?: boolean;
  onVmmsNotifications?: () => void;
  onLogout: () => void;
};

export function ProfileScreen({ user, roleLine, refreshing, onRefresh, onPersonalDetails, onPassword, onDeleteAccount, repairs, vmmsNotifications = false, onVmmsNotifications, onLogout }: Props) {
  const summary = repairs ? repairsRow(repairs.preferences) : null;
  const [notificationLoad, setNotificationLoad] = useState<{
    userId: string;
    preferences: VmmsNotificationPreferences | null;
    failed: boolean;
  } | null>(null);
  useEffect(() => {
    if (!vmmsNotifications) return;
    let active = true;
    void getVmmsNotificationPreferences()
      .then((preferences) => {
        if (active) setNotificationLoad({ userId: user.id, preferences, failed: false });
      })
      .catch(() => {
        if (active) setNotificationLoad({ userId: user.id, preferences: null, failed: true });
      });
    return () => { active = false; };
  }, [user.id, vmmsNotifications]);
  const vmmsRole = user.roles.find((item) => item.system === "VMMS")?.role;
  const vmmsRoleForSettings: VmmsMobileRole = vmmsRole === "CHIEF_MECHANIC" ? "CHIEF_MECHANIC" : "MECHANIC";
  const currentNotificationLoad = notificationLoad?.userId === user.id ? notificationLoad : null;
  const vmmsSummary = currentNotificationLoad?.preferences
    ? vmmsMobileNotificationSummary(currentNotificationLoad.preferences, vmmsRoleForSettings)
    : currentNotificationLoad?.failed ? "Couldn't load. Tap to try again." : "Loading alert preferences...";
  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[ui.navy]} tintColor={ui.navy} />}
    >
      <Card style={styles.identity}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText} maxFontSizeMultiplier={1.2}>{initials(user.name)}</Text>
        </View>
        <View style={styles.middle}>
          <Text style={styles.name}>{user.name}</Text>
          {roleLine ? <Text style={styles.line}>{roleLine}</Text> : null}
          <Text style={[styles.line, styles.email]} numberOfLines={1}>{user.email}</Text>
        </View>
      </Card>

      <SectionHead title="Account" />
      <Card style={styles.inset}>
        <SettingRow icon={UserRound} title="Personal details" caption={user.contact || "No mobile number yet"} onPress={onPersonalDetails} />
        <Divider inset={66} />
        <SettingRow icon={LockKeyhole} title="Password and security" caption="Change your password" onPress={onPassword} />
        {onDeleteAccount ? (
          <>
            <Divider inset={66} />
            <SettingRow icon={UserRoundX} title="Delete account" caption="At once, with your password" onPress={onDeleteAccount} />
          </>
        ) : null}
      </Card>

      {(repairs && summary) || vmmsNotifications ? (
        <>
          <SectionHead title="Notifications" />
          <Card style={styles.inset}>
            {repairs && summary ? <SettingRow icon={Wrench} title="Repairs" caption={summary.text} warn={summary.warn} onPress={repairs.onOpen} /> : null}
            {repairs && summary && vmmsNotifications ? <Divider inset={66} /> : null}
            {vmmsNotifications ? <SettingRow icon={BellRing} title="Maintenance" caption={vmmsSummary} onPress={onVmmsNotifications ?? (() => undefined)} /> : null}
          </Card>
        </>
      ) : null}

      <Pressable accessibilityRole="button" onPress={onLogout} style={({ pressed }) => [styles.logout, pressed && styles.pressed]}>
        <LogOut size={18} color={ui.lateFg} strokeWidth={2.2} />
        <Text style={styles.logoutText}>Log out</Text>
      </Pressable>
    </ScrollView>
  );
}

function SettingRow({ icon: Icon, title, caption, warn = false, onPress }: { icon: LucideIcon; title: string; caption: string; warn?: boolean; onPress: () => void }) {
  return (
    <Row label={`${title}. ${caption}`} onPress={onPress} style={styles.row}>
      <View style={styles.tile}>
        <Icon size={19} color={ui.navy} strokeWidth={2} />
      </View>
      <View style={styles.middle}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={[type.cap, warn && { color: ui.soonFg }]} numberOfLines={1}>{caption}</Text>
      </View>
      <ChevronRight size={18} color={ui.faint} />
    </Row>
  );
}

function repairsRow({ view, error, pushPermission }: Pick<VrmsPreferencesSource, "view" | "error" | "pushPermission">) {
  if (!view) return { text: error ? "Couldn't load. Tap to try again." : "Push, Inbox and email", warn: false };
  if (view.pushAvailable && pushPermission === "blocked") return { text: "Push is off on this phone", warn: true };
  return { text: repairsSummary(view), warn: false };
}

const initials = (name: string) =>
  name.trim().split(/\s+/).map((part) => part[0] ?? "").slice(0, 2).join("").toUpperCase();

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: ui.page },
  content: { paddingTop: 4, paddingBottom: 32 },
  inset: { marginHorizontal: 16 },
  identity: { marginHorizontal: 16, padding: 16, flexDirection: "row", alignItems: "center", gap: 14 },
  avatar: { width: 56, height: 56, borderRadius: 28, backgroundColor: ui.navy, alignItems: "center", justifyContent: "center" },
  avatarText: { color: "#ffffff", fontSize: 19, fontWeight: "600" },
  middle: { flex: 1, minWidth: 0 },
  name: { fontSize: 18, fontWeight: "600", letterSpacing: -0.2, color: ui.ink },
  line: { fontSize: 14, color: ui.muted },
  email: { marginTop: 2 },
  row: { minHeight: 60 },
  tile: { width: 36, height: 36, borderRadius: 11, backgroundColor: ui.soft, alignItems: "center", justifyContent: "center" },
  rowTitle: { fontSize: 15, fontWeight: "500", color: ui.ink },
  logout: { marginHorizontal: 16, marginTop: 24, minHeight: 52, borderRadius: radius.button, backgroundColor: ui.card, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderWidth: 1, borderColor: ui.hairline },
  logoutText: { fontSize: 16, fontWeight: "600", color: ui.lateFg },
  pressed: { backgroundColor: ui.softPress },
});

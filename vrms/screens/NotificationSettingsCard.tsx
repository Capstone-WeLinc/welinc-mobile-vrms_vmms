import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Linking, Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { showToast } from '../ui/feedback';

import { vrmsApi } from '../api/client';
import {
  applyChange,
  bellDisabled,
  bellNote,
  EMAIL_UNAVAILABLE_TEXT,
  groupPreferences,
  PUSH_BLOCKED_TEXT,
  type NotificationPreference,
  type NotificationPreferences,
  type PreferenceChange,
  type PushPermission,
} from '../logic/push';
import { readPushPermission } from '../push/pushDevice';
import { colors } from '../theme';

const URL = '/vrms/notifications/preferences';

// VRMS spec 0035, AC-17 and AC-18: Profile, Notifications for a person with VRMS. The VRMS types
// they can receive, each with Bell, Email and Push, locked exactly like the web; a switch saves at
// once. Push hides when the server sends none; a phone that blocks the app shows the settings line.
export function NotificationSettingsCard() {
  const [view, setView] = useState<NotificationPreferences | null>(null);
  const [failed, setFailed] = useState(false);
  const [permission, setPermission] = useState<PushPermission | null>(null);
  const latest = useRef(0);
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  const load = useCallback(async () => {
    try {
      const { data } = await vrmsApi.get<NotificationPreferences>(URL);
      setView(data);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    let active = true;
    vrmsApi
      .get<NotificationPreferences>(URL)
      .then(({ data }) => {
        if (active) setView(data);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    const check = () => void readPushPermission().then(setPermission).catch(() => undefined);
    check();
    // Back from the phone's settings: show the new permission
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  const save = (change: PreferenceChange) => {
    const before = viewRef.current;
    if (!before) return;
    const mine = ++latest.current;
    setView(applyChange(before, change));
    vrmsApi
      .put<NotificationPreferences>(URL, [change])
      .then(({ data }) => {
        if (mine === latest.current) setView(data);
      })
      .catch(() => {
        if (mine !== latest.current) return;
        setView(before);
        showToast('Not saved', { description: "Couldn't save your notification settings. Try again." });
      });
  };

  return (
    <View style={styles.card}>
      {/* One card per system, so VMMS's settings can sit beside it later under their own name */}
      <Text style={styles.overline}>NOTIFICATIONS</Text>
      <Text style={styles.title}>Repairs (VRMS)</Text>
      <Text style={[styles.note, styles.gap]}>
        Repair ticket alerts: the bell in VRMS on the web, email, and push to this phone.
      </Text>
      {!view && !failed ? (
        <ActivityIndicator color={colors.primary} accessibilityLabel="Loading notification settings" />
      ) : failed || !view ? (
        <View style={styles.center}>
          <Text style={styles.note}>Couldn&apos;t load your notification settings.</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setFailed(false);
              void load();
            }}
            style={styles.linkButton}
          >
            <Text style={styles.linkText}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        <>
          {view.pushAvailable && permission !== null && permission !== 'granted' && (
            <View style={styles.notice}>
              <Text style={styles.noticeText}>{PUSH_BLOCKED_TEXT}</Text>
              <Pressable accessibilityRole="button" onPress={() => void Linking.openSettings()} style={styles.linkButton}>
                <Text style={styles.linkText}>Open settings</Text>
              </Pressable>
            </View>
          )}
          {!view.emailAvailable && <Text style={[styles.note, styles.gap]}>{EMAIL_UNAVAILABLE_TEXT}</Text>}
          {view.types.length === 0 && <Text style={styles.note}>Nothing in VRMS notifies you yet.</Text>}
          {groupPreferences(view.types).map(({ group, types }) => (
            <View key={group} style={styles.group}>
              <View style={styles.headRow}>
                <Text style={styles.groupTitle}>{group.toUpperCase()}</Text>
                <Text style={styles.colHead}>Bell</Text>
                <Text style={styles.colHead}>Email</Text>
                {view.pushAvailable && <Text style={styles.colHead}>Push</Text>}
              </View>
              {types.map((pref) => (
                <Row key={pref.type} pref={pref} view={view} onChange={save} />
              ))}
            </View>
          ))}
        </>
      )}
    </View>
  );
}

function Row({
  pref,
  view,
  onChange,
}: {
  pref: NotificationPreference;
  view: NotificationPreferences;
  onChange: (change: PreferenceChange) => void;
}) {
  const note = bellNote(pref);
  return (
    <View style={styles.row}>
      <View style={styles.label}>
        <Text style={styles.labelText}>{pref.label}</Text>
        {note && <Text style={styles.note}>{note}</Text>}
      </View>
      <View style={styles.col}>
        <Switch
          value={pref.bell}
          disabled={bellDisabled(pref)}
          onValueChange={(bell) => onChange({ type: pref.type, bell })}
          accessibilityLabel={`Bell: ${pref.label}`}
          trackColor={{ true: colors.primary, false: colors.secondary }}
        />
      </View>
      <View style={styles.col}>
        <Switch
          value={view.emailAvailable && pref.email}
          disabled={!view.emailAvailable}
          onValueChange={(email) => onChange({ type: pref.type, email })}
          accessibilityLabel={`Email: ${pref.label}`}
          trackColor={{ true: colors.primary, false: colors.secondary }}
        />
      </View>
      {view.pushAvailable && (
        <View style={styles.col}>
          <Switch
            value={pref.push.value}
            onValueChange={(push) => onChange({ type: pref.type, push })}
            accessibilityLabel={`Push: ${pref.label}`}
            trackColor={{ true: colors.primary, false: colors.secondary }}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: 8,
    padding: 16,
    marginBottom: 12,
    shadowColor: colors.foreground,
    shadowOpacity: 0.04,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
  overline: { fontSize: 11, fontWeight: '700', letterSpacing: 0.6, color: colors.mutedForeground },
  title: { fontSize: 17, fontWeight: '800', color: colors.foreground, marginBottom: 2 },
  center: { alignItems: 'center', gap: 8, paddingVertical: 12 },
  notice: { borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 12, marginVertical: 8, gap: 6 },
  noticeText: { color: colors.foreground, fontSize: 14 },
  note: { color: colors.mutedForeground, fontSize: 12, marginTop: 2 },
  gap: { marginBottom: 8 },
  linkButton: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  linkText: { color: colors.primary, fontWeight: '700', fontSize: 14 },
  group: { marginTop: 12 },
  headRow: { flexDirection: 'row', alignItems: 'flex-end', paddingBottom: 4 },
  groupTitle: { flex: 1, color: colors.mutedForeground, fontSize: 11, fontWeight: '700', letterSpacing: 0.5 },
  colHead: { width: 56, textAlign: 'center', color: colors.mutedForeground, fontSize: 12 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    paddingVertical: 6,
  },
  label: { flex: 1, paddingRight: 4 },
  labelText: { color: colors.foreground, fontSize: 14 },
  col: { width: 56, alignItems: 'center' },
});

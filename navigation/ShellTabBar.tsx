import { useEffect, useState, type ReactNode } from "react";
import { Animated, Easing, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Bell, CircleUserRound, ClipboardCheck, LayoutDashboard, Wrench, type LucideIcon } from "lucide-react-native";

import type { ScreenKey } from "../vrms/logic/audiences";

// VRMS spec 0035 child 0002, AC-1 (K6 board): the bottom tab bar with labels and Lucide outline
// icons, a Material 3 style indicator pill (64 x 32) in a navy tint behind the current tab, growing in, and the Inbox badge. Its
// white runs under the phone's navigation bar (edge to edge), so 3-button and gesture
// navigation read as one surface with it.

export const TAB_LABELS: Record<ScreenKey, string> = {
  dashboard: "Dashboard",
  "work-orders": "Maintenance",
  repairs: "Repairs",
  notifications: "Inbox",
  profile: "Profile",
};

const TAB_ICONS: Record<ScreenKey, LucideIcon> = {
  dashboard: LayoutDashboard,
  "work-orders": ClipboardCheck,
  repairs: Wrench,
  notifications: Bell,
  profile: CircleUserRound,
};

const NAVY = "#1a1f6e";
const MUTED = "#64748b";

type Props = {
  tabs: ScreenKey[];
  current: ScreenKey;
  onPress: (key: ScreenKey) => void;
  /** The Inbox badge: VMMS `counts.unread` plus VRMS `counts.unreadGroups`. */
  inboxBadge: number;
  /** Drawn right above the tabs (the working on bar). */
  above?: ReactNode;
  /** Full screen flows hide the bar. */
  hidden?: boolean;
};

export function ShellTabBar({ tabs, current, onPress, inboxBadge, above, hidden }: Props) {
  const insets = useSafeAreaInsets();
  if (hidden) return null;
  return (
    <View>
      {above}
      <View accessibilityRole="tablist" style={[styles.bar, { paddingBottom: insets.bottom + 8 }]}>
        {tabs.map((key) => {
          const on = key === current;
          const Icon = TAB_ICONS[key];
          const badge = key === "notifications" && inboxBadge > 0 ? (inboxBadge > 99 ? "99+" : String(inboxBadge)) : null;
          return (
            <Pressable
              key={key}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={badge ? `${TAB_LABELS[key]}, ${badge} unread` : TAB_LABELS[key]}
              onPress={() => onPress(key)}
              style={styles.tab}
            >
              <View style={styles.pill}>
                <Indicator on={on} />
                <Icon size={22} strokeWidth={on ? 2.4 : 1.8} color={on ? NAVY : MUTED} />
              </View>
              <Text numberOfLines={1} style={[styles.label, on && styles.labelOn]}>
                {TAB_LABELS[key]}
              </Text>
              {badge ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{badge}</Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** The current tab's pill: grows out from the icon over 150 ms (Material 3's active indicator). */
function Indicator({ on }: { on: boolean }) {
  const [grow] = useState(() => new Animated.Value(on ? 1 : 0));
  useEffect(() => {
    Animated.timing(grow, { toValue: on ? 1 : 0, duration: on ? 150 : 0, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [grow, on]);
  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.indicator, { opacity: grow, transform: [{ scaleX: grow.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }) }] }]}
    />
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    backgroundColor: "#ffffff",
    borderTopWidth: 1,
    borderTopColor: "#e6e9f1",
    paddingTop: 8,
    paddingHorizontal: 4,
  },
  tab: { flex: 1, minWidth: 0, alignItems: "center", gap: 4, minHeight: 52 },
  pill: { width: 64, height: 32, alignItems: "center", justifyContent: "center" },
  indicator: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, borderRadius: 16, backgroundColor: "#dde2f3" },
  label: { fontSize: 11, fontWeight: "500", color: MUTED, letterSpacing: -0.1 },
  labelOn: { color: NAVY, fontWeight: "700" },
  badge: {
    position: "absolute",
    top: 0,
    left: "50%",
    marginLeft: 6,
    minWidth: 18,
    height: 18,
    borderRadius: 999,
    backgroundColor: "#b42318",
    borderWidth: 2,
    borderColor: "#ffffff",
    paddingHorizontal: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { color: "#ffffff", fontSize: 10, fontWeight: "700" },
});

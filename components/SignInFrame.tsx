import { ChevronLeft } from "lucide-react-native";
import { useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { BackHandler, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Path, Polygon } from "react-native-svg";

import { Button } from "../vrms/ui/primitives";
import { TOUCH, radius, ui } from "../vrms/ui/tokens";

// Row 76, sign in board A: the portal's dark navy family. A navy top with faint route lines and
// the gold WeLinc mark, then a white panel holding the step. Sign in, the email code and the
// password reset all draw in it. With the keyboard open the panel scrolls up over the navy.

const NAVY = "#0f1445";
const TOP = 290;

type Props = {
  title: string;
  subtitle?: ReactNode;
  error?: string | null;
  notice?: string | null;
  back?: { label: string; onPress: () => void; disabled?: boolean };
  /** Android's own Back, when it should differ from the back link (a step back inside a flow). */
  onHardwareBack?: () => void;
  children: ReactNode;
};

export function SignInFrame({ title, subtitle, error, notice, back, onHardwareBack, children }: Props) {
  // U-1: these steps are state swaps, not screens, so Android's Back would close the app and lose
  // what was typed. It follows the back link instead, and waits while a request is running.
  const hardwareBack = useRef<{ run: () => void; busy: boolean } | null>(null);
  const run = onHardwareBack ?? back?.onPress;
  const busy = Boolean(back?.disabled);
  useEffect(() => {
    hardwareBack.current = run ? { run, busy } : null;
  });
  const handlesBack = Boolean(run);
  useEffect(() => {
    if (!handlesBack) return;
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      const current = hardwareBack.current;
      if (!current) return false;
      if (!current.busy) current.run();
      return true;
    });
    return () => listener.remove();
  }, [handlesBack]);
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  return (
    <View style={styles.page}>
      <KeyboardAwareScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" bottomOffset={24}>
        <View style={styles.top}>
          <RouteLines />
          <View style={styles.brand}>
            <WelincMark />
            <Text style={styles.brandName}>WeLinc Logistics</Text>
          </View>
        </View>
        <View style={[styles.panel, { minHeight: Math.max(height - TOP, 0), paddingBottom: insets.bottom + 32 }]}>
          <View>
            <Text style={styles.title} accessibilityRole="header">{title}</Text>
            {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
          </View>
          {notice ? <Text style={[styles.message, styles.notice]}>{notice}</Text> : null}
          {error ? <Text accessibilityRole="alert" style={[styles.message, styles.error]}>{error}</Text> : null}
          {children}
        </View>
      </KeyboardAwareScrollView>
      {back ? (
        <Pressable
          onPress={back.onPress}
          disabled={back.disabled}
          accessibilityRole="button"
          accessibilityLabel={back.label}
          style={[styles.back, { top: insets.top + 4 }]}
        >
          <ChevronLeft size={24} color="#ffffff" />
          <Text style={styles.backText}>{back.label}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** The step's main button: gold with navy text. */
export function SignInButton(props: Omit<ComponentProps<typeof Button>, "tone" | "style">) {
  return <Button {...props} tone="gold" style={styles.button} />;
}

/** A quiet text button. Centred by default; `align="end"` sits it flush with the right edge of the fields above. */
export function TextLink({
  label,
  onPress,
  disabled = false,
  align = "center",
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  align?: "center" | "end";
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      style={[styles.link, align === "end" && styles.linkEnd]}
    >
      <Text style={[styles.linkText, disabled && { color: ui.muted }]}>{label}</Text>
    </Pressable>
  );
}

function WelincMark() {
  return (
    <Svg width={76} height={43} viewBox="120 285 790 450" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Polygon points="310,288 460,288 272,731 122,731" fill={ui.gold} />
      <Polygon points="541,288 693,288 505,731 355,731" fill={ui.gold} />
      <Polygon points="754,288 906,288 762,627 907,627 907,731 566,731" fill={ui.gold} />
    </Svg>
  );
}

/** Faint routes between depots behind the mark; decoration only. */
function RouteLines() {
  return (
    <Svg
      style={StyleSheet.absoluteFill}
      viewBox="0 0 400 290"
      preserveAspectRatio="xMidYMid slice"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Path d="M-10 70 C 60 60, 90 120, 150 110 S 260 40, 330 70 S 400 120, 420 100" stroke="#252c7a" strokeWidth={1.5} fill="none" />
      <Path
        d="M-10 210 C 50 190, 110 240, 170 220 S 280 170, 340 200 S 400 250, 420 240"
        stroke="#252c7a"
        strokeWidth={1.5}
        strokeDasharray="4 6"
        fill="none"
      />
      <Path d="M60 -10 C 70 60, 40 140, 80 200 S 120 280, 110 300" stroke="#252c7a" strokeWidth={1.5} strokeDasharray="4 6" fill="none" />
      {[
        [150, 110],
        [330, 70],
        [80, 200],
        [340, 200],
      ].map(([cx, cy]) => (
        <Circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={4.5} stroke="#3a4296" strokeWidth={2} fill={NAVY} />
      ))}
    </Svg>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: NAVY },
  scroll: { flexGrow: 1 },
  top: { height: TOP, overflow: "hidden" },
  brand: { position: "absolute", top: 96, left: 0, right: 0, alignItems: "center", gap: 10 },
  brandName: { fontSize: 19, fontWeight: "700", color: "#ffffff", letterSpacing: -0.2 },
  panel: {
    flexGrow: 1,
    backgroundColor: "#ffffff",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingTop: 32,
    paddingHorizontal: 24,
    gap: 18,
  },
  back: { position: "absolute", left: 8, flexDirection: "row", alignItems: "center", minHeight: TOUCH, paddingRight: 12 },
  backText: { fontSize: 16, fontWeight: "600", color: "#ffffff" },
  title: { fontSize: 28, fontWeight: "800", letterSpacing: -0.6, lineHeight: 34, color: ui.ink },
  subtitle: { fontSize: 15, lineHeight: 21, color: "#475569", marginTop: 6 },
  message: { fontSize: 14, lineHeight: 20, padding: 14, borderRadius: radius.field, overflow: "hidden" },
  notice: { backgroundColor: ui.navyTint, color: ui.navy },
  error: { backgroundColor: ui.lateBg, color: ui.lateFg },
  button: { minHeight: 54, borderRadius: 14, borderWidth: 0 },
  link: { alignSelf: "center", minHeight: TOUCH, paddingHorizontal: 12, justifyContent: "center" },
  linkEnd: { alignSelf: "flex-end", paddingRight: 0 },
  linkText: { fontSize: 15, fontWeight: "600", color: ui.navy },
});

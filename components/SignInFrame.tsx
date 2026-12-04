import { ChevronLeft } from "lucide-react-native";
import type { ReactNode } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";

import { TOUCH, radius, ui } from "../vrms/ui/tokens";

const welincLogo = require("../assets/welinc_logo.jpg");

type Props = {
  title: string;
  subtitle?: ReactNode;
  error?: string | null;
  notice?: string | null;
  back?: { label: string; onPress: () => void; disabled?: boolean };
  children: ReactNode;
};

/** Every signed out screen: the logo, what this step asks, then its fields and one main button. */
export function SignInFrame({ title, subtitle, error, notice, back, children }: Props) {
  return (
    <View style={styles.page}>
      <View style={styles.bar}>
        {back ? (
          <Pressable onPress={back.onPress} disabled={back.disabled} accessibilityRole="button" accessibilityLabel={back.label} style={styles.back}>
            <ChevronLeft size={24} color={ui.navy} />
            <Text style={styles.backText}>{back.label}</Text>
          </Pressable>
        ) : null}
      </View>
      <KeyboardAwareScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" bottomOffset={24}>
        <View style={styles.logoTile}>
          <Image source={welincLogo} style={styles.logo} resizeMode="cover" accessibilityLabel="WeLinc Logistics" />
        </View>
        <View>
          <Text style={styles.title} accessibilityRole="header">{title}</Text>
          {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
        </View>
        {notice ? <Text style={[styles.message, styles.notice]}>{notice}</Text> : null}
        {error ? <Text accessibilityRole="alert" style={[styles.message, styles.error]}>{error}</Text> : null}
        {children}
      </KeyboardAwareScrollView>
    </View>
  );
}

/** A quiet text button under the main one. */
export function TextLink({ label, onPress, disabled = false }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled }} style={styles.link}>
      <Text style={[styles.linkText, disabled && { color: ui.muted }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: ui.page },
  bar: { minHeight: 56, paddingHorizontal: 8, justifyContent: "center" },
  back: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", minHeight: TOUCH, paddingRight: 12 },
  backText: { fontSize: 16, fontWeight: "600", color: ui.navy },
  content: { width: "100%", maxWidth: 440, alignSelf: "center", paddingHorizontal: 20, paddingTop: 16, paddingBottom: 32, gap: 18 },
  logoTile: { width: 56, height: 56, borderRadius: 16, overflow: "hidden" },
  logo: { width: "100%", height: "100%", transform: [{ scale: 1.55 }] },
  title: { fontSize: 32, fontWeight: "700", letterSpacing: -0.8, lineHeight: 38, color: ui.ink },
  subtitle: { fontSize: 15, lineHeight: 21, color: ui.body, marginTop: 4 },
  message: { fontSize: 14, lineHeight: 20, padding: 14, borderRadius: radius.field, overflow: "hidden" },
  notice: { backgroundColor: ui.navyTint, color: ui.navy },
  error: { backgroundColor: ui.lateBg, color: ui.lateFg },
  link: { alignSelf: "center", minHeight: TOUCH, paddingHorizontal: 12, justifyContent: "center" },
  linkText: { fontSize: 15, fontWeight: "600", color: ui.navy },
});

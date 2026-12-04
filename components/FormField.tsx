import { Eye, EyeOff } from "lucide-react-native";
import { useState, type Ref } from "react";
import { Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from "react-native";

import { TOUCH, radius, ui } from "../vrms/ui/tokens";

type Props = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
  hint?: string;
  prefix?: string;
  /** A password: hidden, with a button to show it. */
  secret?: boolean;
  inputRef?: Ref<TextInput>;
  /** The sign in screens' larger field: 52 high, radius 14, navy border while typing. */
  variant?: "form" | "signin";
} & Omit<TextInputProps, "value" | "onChange" | "onChangeText" | "style" | "secureTextEntry">;

/** One labelled text field in the Repairs form look, with its hint or error under it. */
export function FormField({ label, value, onChange, error, hint, prefix, secret = false, inputRef, variant = "form", ...input }: Props) {
  const [shown, setShown] = useState(false);
  const [focused, setFocused] = useState(false);
  const signin = variant === "signin";
  const under = error || hint;
  return (
    <View>
      <Text style={styles.label}>{label}</Text>
      <View style={[styles.field, signin && styles.fieldSignin, signin && focused && styles.fieldFocused, error ? styles.fieldError : null]}>
        {prefix ? <Text style={styles.prefix}>{prefix}</Text> : null}
        <TextInput
          ref={inputRef}
          accessibilityLabel={label}
          value={value}
          onChangeText={onChange}
          placeholderTextColor={ui.muted}
          secureTextEntry={secret && !shown}
          style={styles.input}
          {...input}
          onFocus={(event) => {
            setFocused(true);
            input.onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            input.onBlur?.(event);
          }}
        />
        {secret ? (
          <Pressable
            onPress={() => setShown((on) => !on)}
            accessibilityRole="button"
            accessibilityLabel={shown ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
            style={styles.eye}
          >
            {shown ? <EyeOff size={20} color={ui.mutedStrong} /> : <Eye size={20} color={ui.mutedStrong} />}
          </Pressable>
        ) : null}
      </View>
      {under ? (
        <Text style={[styles.under, error ? styles.underError : null]} accessibilityRole={error ? "alert" : undefined}>
          {under}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 14, fontWeight: "600", color: ui.inkSoft, marginBottom: 6 },
  field: { flexDirection: "row", alignItems: "center", minHeight: TOUCH + 4, borderRadius: radius.field, borderWidth: 1, borderColor: ui.tabLine, backgroundColor: ui.card },
  fieldSignin: { minHeight: 52, borderRadius: 14, borderWidth: 1.5, borderColor: "#cbd5e1" },
  fieldFocused: { borderColor: ui.navy },
  fieldError: { borderColor: ui.lateFg },
  prefix: { paddingLeft: 14, fontSize: 16, color: ui.muted },
  input: { flex: 1, minWidth: 0, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: ui.ink },
  eye: { width: TOUCH, minHeight: TOUCH, alignItems: "center", justifyContent: "center" },
  under: { fontSize: 13, color: ui.muted, marginTop: 6 },
  underError: { color: ui.lateFg, fontWeight: "600" },
});

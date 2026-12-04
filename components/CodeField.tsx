import type { Ref } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";

import { ui } from "../vrms/ui/tokens";

export const CODE_LENGTH = 6;

type Props = {
  label: string;
  value: string;
  onChange: (code: string) => void;
  onSubmit: () => void;
  disabled?: boolean;
  inputRef?: Ref<TextInput>;
};

/** The emailed 6 digit code: one real field (so paste and autofill work) drawn as six boxes. */
export function CodeField({ label, value, onChange, onSubmit, disabled = false, inputRef }: Props) {
  return (
    <View>
      <View pointerEvents="none" style={styles.boxes}>
        {Array.from({ length: CODE_LENGTH }, (_, index) => (
          <View key={index} style={[styles.box, index === Math.min(value.length, CODE_LENGTH - 1) && styles.boxNow]}>
            <Text style={styles.digit} maxFontSizeMultiplier={1.2}>{value[index] ?? ""}</Text>
          </View>
        ))}
      </View>
      <TextInput
        ref={inputRef}
        accessibilityLabel={label}
        autoComplete="one-time-code"
        autoFocus
        caretHidden
        selectionColor="transparent"
        underlineColorAndroid="transparent"
        editable={!disabled}
        keyboardType="number-pad"
        maxLength={CODE_LENGTH}
        onChangeText={(text) => onChange(text.replace(/\D/g, "").slice(0, CODE_LENGTH))}
        onSubmitEditing={onSubmit}
        style={styles.input}
        textContentType="oneTimeCode"
        value={value}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  boxes: { flexDirection: "row", gap: 8 },
  box: { flex: 1, height: 56, borderRadius: 14, borderWidth: 1, borderColor: ui.tabLine, backgroundColor: ui.card, alignItems: "center", justifyContent: "center" },
  boxNow: { borderWidth: 2, borderColor: ui.navy },
  digit: { fontFamily: "monospace", fontSize: 22, fontWeight: "600", color: ui.ink },
  // The real field covers the boxes but never shows: a transparent text colour alone still draws the
  // digits on some Android skins (MIUI), all bunched in the first box, so it is near invisible too
  input: { ...StyleSheet.absoluteFill, opacity: 0.01, fontSize: 1, color: "transparent", backgroundColor: "transparent" },
});

import { useNavigation, type NavigationAction } from '@react-navigation/native';
import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, Plate } from './primitives';
import { Sheet, type SheetHandle } from './Sheet';
import { TOUCH, type, ui } from './tokens';

// VRMS spec 0035 child 0002: every place a mechanic or chief types is a pushed full screen form,
// never a sheet (the keyboard over a short sheet was unreliable on Android). The action sits in the
// navy top bar, the field sits at the top, and leaving with typed text asks first: Cancel, the
// Android back button and any other pop all pass through the same guard.

/**
 * Guards a form against losing typed text. `done` leaves without asking, after a good send;
 * `guard` is the confirm sheet, rendered by the screen (AC-5).
 */
export function useFormExit(dirty: boolean, title = 'Discard what you typed?', message = 'It isn’t saved anywhere.') {
  const navigation = useNavigation();
  const dirtyRef = useRef(dirty);
  const leaving = useRef(false);
  const sheet = useRef<SheetHandle>(null);
  const pending = useRef<NavigationAction | null>(null);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  useEffect(
    () =>
      navigation.addListener('beforeRemove', (event) => {
        if (leaving.current || !dirtyRef.current) return;
        event.preventDefault();
        pending.current = event.data.action;
        Keyboard.dismiss();
        sheet.current?.open();
      }),
    [navigation],
  );

  const cancel = useCallback(() => navigation.goBack(), [navigation]);
  const done = useCallback((go: () => void) => {
    leaving.current = true;
    go();
  }, []);
  const discard = useCallback(() => {
    leaving.current = true;
    sheet.current?.close();
    if (pending.current) navigation.dispatch(pending.current);
  }, [navigation]);
  const guard = (
    <Sheet ref={sheet} title={title}>
      <Text style={type.row}>{message}</Text>
      <View style={styles.guardRow}>
        <Button label="Keep editing" tone="line" style={{ flex: 1 }} onPress={() => sheet.current?.close()} />
        <Button label="Discard" tone="danger" style={{ flex: 1 }} onPress={discard} />
      </View>
    </Sheet>
  );
  return { cancel, done, guard };
}

type Action = { label: string; onPress: () => void; disabled?: boolean; tone?: 'gold' | 'danger' };

export function FormScreen({
  title,
  plate,
  hint,
  action,
  onCancel,
  guard,
  children,
}: {
  title: string;
  plate?: string;
  hint?: string;
  action: Action;
  onCancel: () => void;
  /** The confirm sheet from `useFormExit`. */
  guard?: ReactNode;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const danger = action.tone === 'danger';
  return (
    <View style={styles.page}>
      <View style={[styles.bar, { paddingTop: insets.top }]}>
        <Pressable onPress={onCancel} style={styles.cancel} accessibilityRole="button" accessibilityLabel="Cancel">
          <Text style={styles.cancelText}>Cancel</Text>
        </Pressable>
        <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
          {title}
        </Text>
        <Pressable
          onPress={action.onPress}
          disabled={action.disabled}
          accessibilityRole="button"
          accessibilityState={{ disabled: Boolean(action.disabled) }}
          style={({ pressed }) => [styles.action, danger && { backgroundColor: ui.lateFg }, action.disabled && { opacity: 0.45 }, pressed && !action.disabled && { transform: [{ scale: 0.96 }] }]}
        >
          <Text style={[styles.actionText, danger && { color: '#ffffff' }]} maxFontSizeMultiplier={1.3}>
            {action.label}
          </Text>
        </Pressable>
      </View>
      <KeyboardAwareScrollView contentContainerStyle={[styles.stack, { paddingBottom: insets.bottom + 24 }]} keyboardShouldPersistTaps="handled" bottomOffset={24}>
        {plate || hint ? (
          <View style={styles.head}>
            {plate ? <Plate plate={plate} /> : null}
            {hint ? <Text style={type.cap}>{hint}</Text> : null}
          </View>
        ) : null}
        {children}
      </KeyboardAwareScrollView>
      {guard}
    </View>
  );
}

export function FormLabel({ text }: { text: string }) {
  return <Text style={styles.label}>{text}</Text>;
}

export function FormError({ text }: { text: string | null | undefined }) {
  return text ? <Text style={styles.error}>{text}</Text> : null;
}

/** A multiline field with its counter; `max` trims what is typed. */
export function FormText({ value, onChange, max, error, minHeight = 140, ...rest }: { value: string; onChange: (text: string) => void; max: number; error?: string | null; minHeight?: number } & Omit<TextInputProps, 'value' | 'onChangeText' | 'onChange'>) {
  return (
    <View style={{ gap: 6 }}>
      <TextInput
        value={value}
        onChangeText={(text) => onChange(text.slice(0, max))}
        multiline
        placeholderTextColor={ui.faint}
        style={[styles.input, { minHeight }, error ? { borderColor: ui.lateFg } : null]}
        {...rest}
      />
      <View style={styles.under}>
        <FormError text={error} />
        <Text style={[type.cap, { marginLeft: 'auto' }]}>
          {value.trim().length} / {max}
        </Text>
      </View>
    </View>
  );
}

/** A one line number field with an optional ₱ or km beside it. */
export function FormNumber({ label, value, onChange, error, prefix, suffix, placeholder, decimal = false, autoFocus }: { label: string; value: string; onChange: (text: string) => void; error?: string; prefix?: string; suffix?: string; placeholder?: string; decimal?: boolean; autoFocus?: boolean }) {
  return (
    <View style={{ gap: 6 }}>
      <FormLabel text={label} />
      <View style={[styles.field, error ? { borderColor: ui.lateFg } : null]}>
        {prefix ? <Text style={styles.affix}>{prefix}</Text> : null}
        <TextInput value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={ui.faint} autoFocus={autoFocus} keyboardType={decimal ? 'decimal-pad' : 'number-pad'} style={styles.fieldInput} accessibilityLabel={label} />
        {suffix ? <Text style={styles.affix}>{suffix}</Text> : null}
      </View>
      <FormError text={error} />
    </View>
  );
}

/** Tap chips for one choice (reasons, people). */
export function FormChips<T extends string>({ options, picked, onPick, label }: { options: { id: T; name: string }[]; picked: T | null; onPick: (id: T) => void; label?: string }) {
  return (
    <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map((option) => {
        const on = option.id === picked;
        return (
          <Pressable key={option.id} onPress={() => onPick(option.id)} style={[styles.chip, on && styles.chipOn]} accessibilityRole="radio" accessibilityState={{ selected: on }}>
            <Text style={[styles.chipText, on && { color: '#ffffff' }]}>{option.name}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: ui.page },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: ui.navy, paddingHorizontal: 8, paddingBottom: 8, minHeight: 56 },
  cancel: { minHeight: TOUCH, justifyContent: 'center', paddingHorizontal: 8 },
  cancelText: { color: '#ffffff', fontSize: 16, fontWeight: '500' },
  title: { flex: 1, color: '#ffffff', fontSize: 17, fontWeight: '700', textAlign: 'center' },
  action: { minHeight: 40, minWidth: 72, paddingHorizontal: 16, borderRadius: 999, backgroundColor: ui.gold, alignItems: 'center', justifyContent: 'center', marginVertical: 4 },
  actionText: { color: ui.navyDeep, fontSize: 15, fontWeight: '700' },
  stack: { paddingHorizontal: 16, paddingTop: 16, gap: 14 },
  guardRow: { flexDirection: 'row', gap: 10 },
  head: { gap: 6 },
  label: { fontSize: 14, fontWeight: '600', color: ui.ink },
  error: { fontSize: 14, color: ui.lateFg, fontWeight: '600', flexShrink: 1 },
  input: { borderRadius: 14, borderWidth: 1.5, borderColor: ui.trackerIdle, backgroundColor: ui.card, padding: 14, fontSize: 16, lineHeight: 22, color: ui.ink, textAlignVertical: 'top' },
  under: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  field: { flexDirection: 'row', alignItems: 'center', minHeight: TOUCH + 4, borderRadius: 14, backgroundColor: ui.card, borderWidth: 1.5, borderColor: ui.trackerIdle, paddingHorizontal: 14, gap: 6 },
  fieldInput: { flex: 1, fontFamily: 'monospace', fontSize: 16, color: ui.ink, paddingVertical: 12 },
  affix: { fontSize: 15, color: ui.muted },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: TOUCH - 4, paddingHorizontal: 14, borderRadius: 999, backgroundColor: ui.card, borderWidth: 1, borderColor: ui.trackerIdle, justifyContent: 'center' },
  chipOn: { backgroundColor: ui.navy, borderColor: ui.navy },
  chipText: { fontSize: 14, fontWeight: '600', color: ui.ink },
});

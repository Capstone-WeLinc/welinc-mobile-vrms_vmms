import { useState } from "react";
import { StyleSheet, Text } from "react-native";

import { FormField } from "../components/FormField";
import type { AuthenticatedUser, AuthService } from "../services/AuthService";
import { isValidPhoneNumber, normalizePhoneNumber } from "../services/phoneNumber";
import { haptic } from "../vrms/ui/feedback";
import { FormScreen, useFormExit } from "../vrms/ui/FormScreen";
import { ui } from "../vrms/ui/tokens";
import { getApiErrorMessage } from "./workOrderModel";
import { notify } from "../components/notify";

// VRMS spec 0035 child 0002, AC-33: Profile's two account rows open these full screen forms
// (typing never happens in a sheet). Same fields, rules and calls as before.

const PASSWORD_RULE = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;
const PASSWORD_HINT = "At least 8 characters, with an uppercase and a lowercase letter, a number and a symbol.";

export function PersonalDetailsScreen({
  user,
  authService,
  onSaved,
}: {
  user: AuthenticatedUser;
  authService: Pick<AuthService, "updateOwnProfile">;
  onSaved: (user: AuthenticatedUser) => void;
}) {
  // The phone shows the digits after +63; a pasted full number is taken as it is
  const savedPhone = normalizePhoneNumber(user.contact ?? "").replace(/^\+63/, "");
  const [name, setName] = useState(user.name);
  const [phone, setPhone] = useState(savedPhone);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = name !== user.name || phone !== savedPhone;
  const { cancel, done, guard } = useFormExit(dirty);

  const contact = fullPhone(phone);
  const nameError = name.trim() ? null : "Enter your full name.";
  const phoneError = contact && !isValidPhoneNumber(contact) ? "Enter 10 digits starting with 9." : null;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const updated = await authService.updateOwnProfile({ name: name.trim().replace(/\s+/g, " "), contact: contact || null });
      haptic.success();
      notify({ kind: "ok", title: "Personal details saved" });
      done(cancel);
      onSaved(updated);
    } catch (failure) {
      haptic.warning();
      setError(getApiErrorMessage(failure, "Couldn't save your details. Try again."));
      setSaving(false);
    }
  };

  return (
    <FormScreen
      title="Personal details"
      onCancel={cancel}
      guard={guard}
      action={{ label: saving ? "Saving…" : "Save", disabled: saving || !dirty || Boolean(nameError || phoneError), onPress: () => void save() }}
    >
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      <FormField label="Full name" value={name} onChange={setName} error={nameError} autoCapitalize="words" autoComplete="name" />
      <FormField
        label="Mobile number"
        value={phone}
        onChange={setPhone}
        error={phoneError}
        prefix="+63"
        placeholder="9171234567"
        keyboardType="phone-pad"
        autoComplete="tel"
      />
      <Text style={styles.note}>You sign in with {user.email}.</Text>
    </FormScreen>
  );
}

export function ChangePasswordScreen({ authService }: { authService: Pick<AuthService, "changeOwnPassword"> }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { cancel, done, guard } = useFormExit(Boolean(current || next || confirm));

  const strong = PASSWORD_RULE.test(next);
  const matches = next === confirm;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await authService.changeOwnPassword({ currentPassword: current, newPassword: next, confirmPassword: confirm });
      haptic.success();
      notify({ kind: "ok", title: "Password updated" });
      done(cancel);
    } catch (failure) {
      haptic.warning();
      setError(getApiErrorMessage(failure, "Couldn't update your password. Try again."));
      setSaving(false);
    }
  };

  return (
    <FormScreen
      title="Change password"
      onCancel={cancel}
      guard={guard}
      action={{ label: saving ? "Saving…" : "Update", disabled: saving || !current || !strong || !matches, onPress: () => void save() }}
    >
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      <FormField label="Current password" value={current} onChange={setCurrent} secret autoCapitalize="none" autoComplete="current-password" />
      <FormField label="New password" value={next} onChange={setNext} secret hint={strong ? undefined : PASSWORD_HINT} autoCapitalize="none" autoComplete="new-password" />
      <FormField
        label="Confirm new password"
        value={confirm}
        onChange={setConfirm}
        secret
        error={confirm && !matches ? "The two new passwords don't match." : null}
        autoCapitalize="none"
        autoComplete="new-password"
      />
    </FormScreen>
  );
}

function fullPhone(typed: string): string {
  const digits = typed.trim().replace(/[\s()-]/g, "");
  if (!digits) return "";
  return normalizePhoneNumber(/^9\d*$/.test(digits) && digits.length <= 10 ? `+63${digits}` : digits);
}

const styles = StyleSheet.create({
  error: { fontSize: 14, fontWeight: "600", color: ui.lateFg },
  note: { fontSize: 14, color: ui.muted },
});

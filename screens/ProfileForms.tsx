import { Trash2 } from "lucide-react-native";
import { useRef, useState } from "react";
import { StyleSheet, Text } from "react-native";

import { ConfirmSheet } from "../components/ConfirmSheet";
import { FormField } from "../components/FormField";
import { deleteAccountErrorText } from "../services/accountErrors";
import type { AuthenticatedUser, AuthService } from "../services/AuthService";
import { isValidPhoneNumber, normalizePhoneNumber } from "../services/phoneNumber";
import { haptic } from "../vrms/ui/feedback";
import { FormScreen, useFormExit } from "../vrms/ui/FormScreen";
import type { SheetHandle } from "../vrms/ui/Sheet";
import { ui } from "../vrms/ui/tokens";
import { getApiErrorMessage } from "./workOrderModel";
import { notify } from "../components/notify";

// VRMS spec 0035 child 0002, AC-33: Profile's account rows open these full screen forms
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
  body: { fontSize: 15, lineHeight: 21, color: ui.body },
  note: { fontSize: 14, color: ui.muted },
});

/**
 * Delete your own account (welinc-auth `POST /auth/profile/delete-account`): at once, no admin
 * approval. The password is typed again, then a confirm sheet names what goes, then the phone
 * signs out and forgets everything of this person.
 */
export function DeleteAccountScreen({
  authService,
  unsent,
  onDeleted,
}: {
  authService: Pick<AuthService, "deleteOwnAccount">;
  /** Repairs changes on this phone not sent yet: they are lost with the account. */
  unsent: () => Promise<number>;
  onDeleted: () => void;
}) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(0);
  const sheet = useRef<SheetHandle>(null);
  const { cancel, guard } = useFormExit(Boolean(password));

  const ask = () => {
    setError(null);
    if (!password) {
      setError("Enter your password.");
      return;
    }
    setWaiting(0);
    void unsent().then(setWaiting).catch(() => undefined);
    sheet.current?.open();
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await authService.deleteOwnAccount(password);
      sheet.current?.close();
      haptic.success();
      onDeleted();
    } catch (failure) {
      sheet.current?.close();
      haptic.warning();
      setError(deleteAccountErrorText(failure));
      setBusy(false);
    }
  };

  return (
    <>
      <FormScreen title="Delete account" onCancel={cancel} guard={guard} action={{ label: "Delete", disabled: busy || !password, onPress: ask }}>
        <Text style={styles.body}>
          Your WeLinc account is deleted at once, for every system you use. You are signed out on every device and can&apos;t sign in again. Your past work stays in the records.
        </Text>
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        <FormField label="Your password" value={password} onChange={setPassword} secret autoCapitalize="none" autoComplete="current-password" editable={!busy} />
      </FormScreen>
      <ConfirmSheet
        ref={sheet}
        icon={Trash2}
        tone="danger"
        title="Delete your account?"
        body={
          waiting > 0
            ? `This can't be undone. ${waiting === 1 ? "1 Repairs change" : `${waiting} Repairs changes`} on this phone haven't been sent and will be lost.`
            : "This can't be undone."
        }
        confirmLabel={busy ? "Deleting…" : "Delete my account"}
        busy={busy}
        onConfirm={() => void remove()}
        onCancel={() => sheet.current?.close()}
      />
    </>
  );
}

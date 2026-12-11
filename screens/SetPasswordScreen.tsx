import { CheckCircle2, Circle } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { FormField } from "../components/FormField";
import { SignInButton, SignInFrame } from "../components/SignInFrame";
import { setPasswordErrorText } from "../services/accountErrors";
import { authErrorCode, type AuthenticatedUser, type AuthService } from "../services/AuthService";
import { ui } from "../vrms/ui/tokens";
import { PASSWORD_REQUIREMENTS } from "./ForgotPasswordScreen";

// welinc-auth: a new account signs in once with the temporary password from its email, then sets
// its own here before anything else opens. The temporary password is the one just typed.

interface SetPasswordScreenProps {
  authService: AuthService;
  email: string;
  temporaryPassword: string;
  onAuthenticated: (user: AuthenticatedUser) => void;
  /** Back to sign in (an expired temporary password, or a wrong one). */
  onBack: (message?: string) => void;
}

export function SetPasswordScreen({ authService, email, temporaryPassword, onAuthenticated, onBack }: SetPasswordScreenProps) {
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rules = PASSWORD_REQUIREMENTS.map(({ id, label, isMet }) => ({ id, label, met: isMet(newPassword) }));
  const incomplete = rules.some((rule) => !rule.met);

  const save = async () => {
    if (loading) return;
    setError(null);
    if (!newPassword || incomplete) {
      setError("Your new password must meet every rule.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("The two passwords don't match.");
      return;
    }
    if (newPassword === temporaryPassword) {
      setError("Pick a password of your own, not the temporary one.");
      return;
    }
    setLoading(true);
    try {
      onAuthenticated(await authService.setFirstPassword({ email, temporaryPassword, newPassword }));
    } catch (caught) {
      const { code } = authErrorCode(caught);
      // The temporary password itself is the problem: back to sign in, where it is typed again
      if (code === "WRONG_CODE" || code === "CODE_EXPIRED") onBack(setPasswordErrorText(caught));
      else setError(setPasswordErrorText(caught));
    } finally {
      setLoading(false);
    }
  };

  return (
    <SignInFrame
      title="Set your password"
      subtitle={
        <>
          Welcome. You signed in with a temporary password for <Text style={styles.strong}>{email}</Text>. Pick your own to go on.
        </>
      }
      error={error}
      back={{ label: "Sign in", onPress: () => onBack(), disabled: loading }}
    >
      <FormField variant="signin" label="New password" value={newPassword} onChange={setNewPassword} secret editable={!loading} autoCapitalize="none" autoComplete="new-password" />
      {newPassword ? (
        <View style={styles.rules}>
          {rules.map(({ id, label, met }) => (
            <View key={id} accessible accessibilityLabel={`${label}. ${met ? "Met" : "Not met"}`} style={styles.rule}>
              {met ? <CheckCircle2 size={18} color={ui.ok} /> : <Circle size={18} color={ui.faint} />}
              <Text style={[styles.ruleText, met && { color: ui.ok }]}>{label}</Text>
            </View>
          ))}
        </View>
      ) : null}
      <FormField
        variant="signin"
        label="Confirm password"
        value={confirmPassword}
        onChange={setConfirmPassword}
        secret
        editable={!loading}
        autoCapitalize="none"
        autoComplete="new-password"
        returnKeyType="done"
        onSubmitEditing={() => void save()}
      />
      <SignInButton label={loading ? "Saving…" : "Set password and sign in"} disabled={loading} onPress={() => void save()} />
    </SignInFrame>
  );
}

const styles = StyleSheet.create({
  strong: { fontWeight: "600", color: ui.ink },
  rules: { gap: 8 },
  rule: { flexDirection: "row", alignItems: "center", gap: 8 },
  ruleText: { fontSize: 14, color: ui.body },
});

import { CheckCircle2, Circle } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View, type TextInput } from "react-native";

import { CODE_LENGTH, CodeField } from "../components/CodeField";
import { FormField } from "../components/FormField";
import { SignInButton, SignInFrame, TextLink } from "../components/SignInFrame";
import { AuthService } from "../services/AuthService";

import { ui } from "../vrms/ui/tokens";

interface ForgotPasswordScreenProps {
  authService: AuthService;
  onBack: () => void;
}

type RecoveryStep = "request" | "verify" | "newPassword" | "complete";

const RESEND_SECONDS = 60;
export const PASSWORD_REQUIREMENTS = [
  {
    id: "length",
    label: "At least 8 characters",
    isMet: (password: string) => password.length >= 8,
  },
  {
    id: "uppercase",
    label: "An uppercase letter",
    isMet: (password: string) => /[A-Z]/.test(password),
  },
  {
    id: "lowercase",
    label: "A lowercase letter",
    isMet: (password: string) => /[a-z]/.test(password),
  },
  {
    id: "number",
    label: "A number",
    isMet: (password: string) => /\d/.test(password),
  },
  {
    id: "punctuation",
    label: "A symbol",
    isMet: (password: string) => /[\p{P}\p{S}]/u.test(password),
  },
] as const;

function isInvalidResetCode(error: unknown): boolean {
  return error instanceof Error && /invalid or expired otp/i.test(error.message);
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export function ForgotPasswordScreen({ authService, onBack }: ForgotPasswordScreenProps) {
  const [step, setStep] = useState<RecoveryStep>("request");
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendWait, setResendWait] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const codeInputRef = useRef<TextInput>(null);
  const cleanEmail = email.trim().toLowerCase();
  const passwordRequirementStatuses = PASSWORD_REQUIREMENTS.map(({ id, label, isMet }) => ({
    id,
    label,
    met: isMet(newPassword),
  }));
  const hasIncompletePasswordRequirements = passwordRequirementStatuses.some(({ met }) => !met);

  useEffect(() => {
    if (resendWait <= 0) return;
    const timer = setTimeout(() => setResendWait((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendWait]);

  useEffect(() => {
    if (step === "verify" && !loading && error) {
      codeInputRef.current?.focus();
    }
  }, [step, loading, error]);

  const requestResetCode = async () => {
    if (loading) return;
    if (!cleanEmail || !cleanEmail.includes("@")) {
      setError("Enter a valid email address.");
      return;
    }

    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      await authService.requestPasswordReset(cleanEmail);
      setOtp("");
      setStep("verify");
      setResendWait(RESEND_SECONDS);
    } catch (requestError) {
      setError(errorMessage(requestError, "We couldn't send the code. Check your connection and try again."));
    } finally {
      setLoading(false);
    }
  };

  const verifyCode = async () => {
    if (loading || otp.length !== CODE_LENGTH) return;
    setError(null);
    setMessage(null);
    setLoading(true);
    try {
      await authService.verifyPasswordResetCode(cleanEmail, otp);
      setStep("newPassword");
    } catch (verifyError) {
      if (isInvalidResetCode(verifyError)) {
        setError("That code isn't right or has expired. Check it, or send a new one.");
        setOtp("");
      } else {
        setError(errorMessage(verifyError, "We couldn't check the code. Check your connection and try again."));
      }
    } finally {
      setLoading(false);
    }
  };

  const resendCode = async () => {
    if (resending || loading || resendWait > 0) return;
    setError(null);
    setMessage(null);
    setResending(true);
    try {
      await authService.requestPasswordReset(cleanEmail);
      setOtp("");
      setResendWait(RESEND_SECONDS);
      setMessage("We sent a new code. The old one no longer works.");
    } catch (resendError) {
      setError(errorMessage(resendError, "We couldn't send the code. Check your connection and try again."));
    } finally {
      setResending(false);
    }
  };

  const resetPassword = async () => {
    if (loading) return;
    setError(null);
    if (newPassword !== confirmPassword) {
      setError("The two passwords don't match.");
      return;
    }
    if (hasIncompletePasswordRequirements) return;

    setLoading(true);
    try {
      await authService.resetPassword({
        email: cleanEmail,
        otp,
        newPassword,
      });
      setStep("complete");
    } catch (resetError) {
      if (isInvalidResetCode(resetError)) {
        setOtp("");
        setStep("verify");
        setError("That code expired. Send a new one, then set your password.");
      } else {
        setError(errorMessage(resetError, "We couldn't change your password. Check your connection and try again."));
      }
    } finally {
      setLoading(false);
    }
  };

  const changeEmail = () => {
    setStep("request");
    setOtp("");
    setError(null);
    setMessage(null);
    setResendWait(0);
  };

  const back = { label: "Sign in", onPress: onBack, disabled: loading };

  if (step === "request") {
    return (
      <SignInFrame title="Reset your password" subtitle="We'll email you a 6 digit code." error={error} back={back}>
        <FormField variant="signin"
          label="Email"
          value={email}
          onChange={setEmail}
          editable={!loading}
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          placeholder="you@welinc.com"
          returnKeyType="send"
          onSubmitEditing={() => void requestResetCode()}
        />
        <SignInButton label={loading ? "Sending…" : "Send code"} disabled={loading} onPress={() => void requestResetCode()} />
      </SignInFrame>
    );
  }

  if (step === "verify") {
    return (
      <SignInFrame
        title="Check your email"
        subtitle={<>If <Text style={styles.strong}>{cleanEmail}</Text> has a WeLinc account, we sent it a 6 digit code.</>}
        notice={message}
        error={error}
        back={back}
        onHardwareBack={changeEmail}
      >
        <CodeField label="6-digit reset code" value={otp} onChange={setOtp} onSubmit={() => void verifyCode()} disabled={loading} inputRef={codeInputRef} />
        <SignInButton label={loading ? "Checking…" : "Verify"} disabled={loading || otp.length !== CODE_LENGTH} onPress={() => void verifyCode()} />
        <View>
          <TextLink
            label={resendWait > 0 ? `Resend code in ${resendWait} s` : resending ? "Sending…" : "Resend code"}
            disabled={resendWait > 0 || resending || loading}
            onPress={() => void resendCode()}
          />
          <TextLink label="Use a different email" disabled={loading} onPress={changeEmail} />
        </View>
      </SignInFrame>
    );
  }

  if (step === "newPassword") {
    return (
      <SignInFrame title="Set a new password" subtitle={<>For <Text style={styles.strong}>{cleanEmail}</Text>.</>} error={error} back={back}>
        <FormField variant="signin" label="New password" value={newPassword} onChange={setNewPassword} secret editable={!loading} autoCapitalize="none" autoComplete="new-password" />
        {newPassword ? (
          <View style={styles.rules}>
            {passwordRequirementStatuses.map(({ id, label, met }) => (
              <View key={id} accessible accessibilityLabel={`${label}. ${met ? "Met" : "Not met"}`} style={styles.rule}>
                {met ? <CheckCircle2 size={18} color={ui.ok} /> : <Circle size={18} color={ui.faint} />}
                <Text style={[styles.ruleText, met && { color: ui.ok }]}>{label}</Text>
              </View>
            ))}
            {hasIncompletePasswordRequirements ? (
              <Text accessibilityRole="alert" style={styles.ruleError}>Password doesn&apos;t meet all requirements.</Text>
            ) : null}
          </View>
        ) : null}
        <FormField variant="signin"
          label="Confirm password"
          value={confirmPassword}
          onChange={setConfirmPassword}
          secret
          editable={!loading}
          autoCapitalize="none"
          autoComplete="new-password"
          returnKeyType="done"
          onSubmitEditing={() => void resetPassword()}
        />
        <SignInButton label={loading ? "Saving…" : "Change password"} disabled={loading} onPress={() => void resetPassword()} />
      </SignInFrame>
    );
  }

  return (
    <SignInFrame title="Password changed" subtitle="Sign in with your new password." onHardwareBack={onBack}>
      <SignInButton label="Sign in" onPress={onBack} />
    </SignInFrame>
  );
}

const styles = StyleSheet.create({
  strong: { fontWeight: "600", color: ui.ink },
  rules: { gap: 8 },
  rule: { flexDirection: "row", alignItems: "center", gap: 8 },
  ruleText: { fontSize: 14, color: ui.body },
  ruleError: { fontSize: 14, fontWeight: "600", color: ui.lateFg },
});

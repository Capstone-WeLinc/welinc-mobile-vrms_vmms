import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { CODE_LENGTH, CodeField } from "../components/CodeField";
import { FormField } from "../components/FormField";
import { SignInFrame, TextLink } from "../components/SignInFrame";
import { AuthService, type AuthenticatedUser, type EmailVerificationChallenge } from "../services/AuthService";
import { showToast } from "../vrms/ui/feedback";
import { Button } from "../vrms/ui/primitives";

interface LoginScreenProps {
  authService: AuthService;
  onAuthenticated: (user: AuthenticatedUser) => void;
  /** No longer used: nothing sits before sign in (kept until App.tsx drops it). */
  onBack?: () => void;
  onForgotPassword: () => void;
}

export function LoginScreen({ authService, onAuthenticated, onForgotPassword }: LoginScreenProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [challenge, setChallenge] = useState<EmailVerificationChallenge | null>(null);
  const [verificationCode, setVerificationCode] = useState("");

  const login = async () => {
    if (!email.trim() || !password) {
      setError("Enter your email address and password.");
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const result = await authService.login(email, password);
      if ("challengeId" in result) {
        setChallenge(result);
      } else {
        onAuthenticated(result);
      }
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : "Unable to sign in.");
    } finally {
      setLoading(false);
    }
  };

  const verifyEmail = async () => {
    if (!challenge || verificationCode.length !== CODE_LENGTH) {
      setError("Enter the 6 digit code sent to your email.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      onAuthenticated(await authService.verifyEmail(challenge.challengeId, verificationCode));
    } catch (verifyError) {
      setError(verifyError instanceof Error ? verifyError.message : "Unable to verify the email.");
    } finally {
      setLoading(false);
    }
  };

  const resendCode = async () => {
    if (!challenge) return;
    setLoading(true);
    setError(null);
    try {
      await authService.resendEmailCode(challenge.challengeId);
      showToast("We sent a new code");
    } catch (resendError) {
      setError(resendError instanceof Error ? resendError.message : "Unable to resend the code.");
    } finally {
      setLoading(false);
    }
  };

  if (challenge) {
    return (
      <SignInFrame
        title="Verify your email"
        subtitle={`Enter the 6 digit code sent to ${challenge.email}.`}
        error={error}
        back={{
          label: "Sign in",
          disabled: loading,
          onPress: () => {
            setChallenge(null);
            setVerificationCode("");
            setError(null);
          },
        }}
      >
        <CodeField label="Verification code" value={verificationCode} onChange={setVerificationCode} onSubmit={() => void verifyEmail()} disabled={loading} />
        <Button label={loading ? "Checking…" : "Verify and sign in"} disabled={loading} onPress={() => void verifyEmail()} />
        <TextLink label="Resend code" disabled={loading} onPress={() => void resendCode()} />
      </SignInFrame>
    );
  }

  return (
    <SignInFrame title="Sign in" subtitle="Your WeLinc account" error={error}>
      <FormField
        label="Email or username"
        value={email}
        onChange={setEmail}
        editable={!loading}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        placeholder="you@welinc.com"
      />
      <View>
        <FormField
          label="Password"
          value={password}
          onChange={setPassword}
          secret
          editable={!loading}
          autoCapitalize="none"
          autoComplete="password"
          returnKeyType="go"
          onSubmitEditing={() => void login()}
        />
        <View style={styles.forgot}>
          <TextLink label="Forgot password?" onPress={onForgotPassword} disabled={loading} />
        </View>
      </View>
      <Button label={loading ? "Signing in…" : "Sign in"} disabled={loading} onPress={() => void login()} />
    </SignInFrame>
  );
}

const styles = StyleSheet.create({
  forgot: { alignItems: "flex-end" },
});

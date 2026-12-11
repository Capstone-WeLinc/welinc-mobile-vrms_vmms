import { useState } from "react";
import { View } from "react-native";

import { CODE_LENGTH, CodeField } from "../components/CodeField";
import { FormField } from "../components/FormField";
import { SignInButton, SignInFrame, TextLink } from "../components/SignInFrame";
import { AuthService, isSetPasswordChallenge, type AuthenticatedUser, type EmailVerificationChallenge, type SetPasswordChallenge } from "../services/AuthService";
import { SetPasswordScreen } from "./SetPasswordScreen";
import { notify } from "../components/notify";

interface LoginScreenProps {
  authService: AuthService;
  onAuthenticated: (user: AuthenticatedUser) => void;
  /** No longer used: nothing sits before sign in (kept until App.tsx drops it). */
  onForgotPassword: () => void;
}

export function LoginScreen({ authService, onAuthenticated, onForgotPassword }: LoginScreenProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [challenge, setChallenge] = useState<EmailVerificationChallenge | null>(null);
  const [verificationCode, setVerificationCode] = useState("");
  // welinc-auth: a temporary password signs in only to set your own
  const [firstSignIn, setFirstSignIn] = useState<SetPasswordChallenge | null>(null);

  const login = async () => {
    if (!email.trim() || !password) {
      setError("Enter your email address and password.");
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const result = await authService.login(email, password);
      if (isSetPasswordChallenge(result)) {
        setFirstSignIn(result);
      } else if ("challengeId" in result) {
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
      notify({ kind: "ok", title: "We sent a new code" });
    } catch (resendError) {
      setError(resendError instanceof Error ? resendError.message : "Unable to resend the code.");
    } finally {
      setLoading(false);
    }
  };

  if (firstSignIn) {
    return (
      <SetPasswordScreen
        authService={authService}
        email={firstSignIn.email}
        temporaryPassword={password}
        onAuthenticated={onAuthenticated}
        onBack={(message) => {
          setFirstSignIn(null);
          setPassword("");
          setError(message ?? null);
        }}
      />
    );
  }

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
        <SignInButton label={loading ? "Checking…" : "Verify and sign in"} disabled={loading} onPress={() => void verifyEmail()} />
        <TextLink label="Resend code" disabled={loading} onPress={() => void resendCode()} />
      </SignInFrame>
    );
  }

  return (
    <SignInFrame title="Sign in" subtitle="Use your WeLinc work account." error={error}>
      <FormField variant="signin"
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
        <FormField variant="signin"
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
        <TextLink label="Forgot password?" onPress={onForgotPassword} disabled={loading} align="end" />
      </View>
      <SignInButton label={loading ? "Signing in…" : "Sign in"} disabled={loading} onPress={() => void login()} />
    </SignInFrame>
  );
}

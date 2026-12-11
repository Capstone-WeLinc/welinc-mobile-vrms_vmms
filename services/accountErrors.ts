import { authErrorCode, getAuthErrorMessage } from "./AuthService";

// welinc-auth's codes for the first sign in (set your password) and deleting your own account, in
// the words a mechanic reads. Anything else keeps the server's message (getAuthErrorMessage).

const tries = (left: number | null) => (left == null ? "" : left === 1 ? " 1 try left." : ` ${left} tries left.`);

export function setPasswordErrorText(error: unknown): string {
  const { code, attemptsLeft } = authErrorCode(error);
  if (code === "WRONG_CODE") return `That temporary password is wrong.${tries(attemptsLeft)}`;
  if (code === "CODE_EXPIRED") return "That temporary password expired. Ask your admin for a new one.";
  if (code === "WEAK_PASSWORD") return "Pick a stronger password: it must meet every rule below.";
  return getAuthErrorMessage(error, "We couldn't set your password. Try again.");
}

export function deleteAccountErrorText(error: unknown): string {
  const { status, code, attemptsLeft } = authErrorCode(error);
  if (code === "WRONG_PASSWORD") return `That password is wrong.${tries(attemptsLeft)}`;
  if (code === "ACCOUNT_LOCKED") return "Too many wrong tries. Your account is locked for now; try again later.";
  if (code === "IS_SUITE_ADMIN") return "A suite admin's account can't be deleted from here.";
  if (code === "LAST_ADMIN") return "You're the last admin of a system. Give another person the admin role first.";
  if (code === "RATE_LIMITED" || status === 429) return "Too many tries. Wait a minute, then try again.";
  if (code === "VALIDATION_FAILED") return "Enter your password.";
  return getAuthErrorMessage(error, "We couldn't delete your account. Try again.");
}

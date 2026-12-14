import { create as createAxios, isAxiosError, type AxiosInstance } from "axios";
import * as SecureStore from "expo-secure-store";
import {
  ACCESS_TOKEN_KEY,
  REFRESH_TOKEN_KEY,
  SystemAccessLostError,
  accessTokenKey,
  clearStoredSession,
  parseAudiences,
  USER_KEY,
  installMobileAuthRefresh,
  MOBILE_CLIENT_ID,
  profileAudience,
  refreshAccessTokenFor,
  refreshFailureOf,
} from "./mobileAuthRefresh";
import { readAudienceState, rememberGrant } from "./mobileAudiences";
import { Platform } from "react-native";

const DEFAULT_API_BASE_URL = "http://localhost:3000";

export const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_BASE_URL?.trim().replace(/\/$/, "") ||
  DEFAULT_API_BASE_URL;

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  contact: string | null;
  profilePicture: string | null;
  roles: { role: string; system: string }[];
}

export type MobileAccessRole = "mechanic" | "chiefMechanic";

export interface MobileUserSummary {
  id: string;
  name: string;
  roles: { role: string; system: string }[];
  temporaryRoles?: string[];
}

export interface MobileRepairReferral {
  id: string;
  status: "QUEUED" | "SENT" | "FAILED" | "ACCEPTED" | "REJECTED" | "CANCELLED";
  repairTicketId: string | null;
  repairTicketNumber: string | null;
  repairStatus: string | null;
  outsideShopName: string | null;
  outcomeReason: string | null;
  lastErrorCode: string | null;
  createdAt?: string;
}

export interface MaintenanceScheduleExtensionRequest {
  id: string;
  actorId?: string;
  actorName: string;
  requestedDueDate: string | null;
  approvedDueDate: string | null;
  reason: string;
  reviewStatus: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
  reviewedByName: string | null;
  reviewReason: string | null;
  requestedAt: string;
  reviewedAt: string | null;
}

export interface MaintenanceScheduleExtensionHistory {
  currentTargetDueDate: string | null;
  requests: MaintenanceScheduleExtensionRequest[];
}

export interface CreatedMaintenanceScheduleExtension
  extends Omit<MaintenanceScheduleExtensionRequest, "reviewedByName" | "reviewReason" | "reviewedAt"> {
  scheduleId: string;
}

interface BackendUserSummary {
  id?: unknown;
  userId?: unknown;
  name?: unknown;
  role?: unknown;
  roles?: unknown;
  temporaryRoles?: unknown;
  status?: unknown;
}

interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  user: AuthenticatedUser;
}

export type EmailVerificationChallenge = {
  status: "EMAIL_VERIFICATION_REQUIRED";
  challengeId: string;
  email: string;
  resendAfter: string;
};
/** A first sign in with a temporary password: no tokens until the person sets their own (welinc-auth). */
export type SetPasswordChallenge = {
  status: "SET_PASSWORD_REQUIRED";
  email: string;
};
type MobileLoginResponse = LoginResponse | EmailVerificationChallenge | SetPasswordChallenge;

/** What a sign in can answer before the person is in. */
export type LoginStep = EmailVerificationChallenge | SetPasswordChallenge;

export function isSetPasswordChallenge(value: unknown): value is SetPasswordChallenge {
  return typeof value === "object" && value !== null && (value as { status?: unknown }).status === "SET_PASSWORD_REQUIRED";
}

/** A welinc-auth error code and its attemptsLeft, if the answer has them. */
export function authErrorCode(error: unknown): { status: number | null; code: string | null; attemptsLeft: number | null } {
  if (!isAxiosError(error) || !error.response) return { status: null, code: null, attemptsLeft: null };
  const data = (error.response.data ?? {}) as { code?: unknown; attemptsLeft?: unknown };
  return {
    status: error.response.status,
    code: typeof data.code === "string" ? data.code : null,
    attemptsLeft: typeof data.attemptsLeft === "number" ? data.attemptsLeft : null,
  };
}

export class AuthService {
  private readonly api: AxiosInstance;

  constructor(apiBaseUrl: string = API_BASE_URL) {
    this.api = createAxios({
      baseURL: apiBaseUrl,
      timeout: 15_000,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
    });
    installMobileAuthRefresh(this.api, apiBaseUrl);
  }

  async login(email: string, password: string): Promise<AuthenticatedUser | LoginStep> {
    try {
      const response = await this.api.post<MobileLoginResponse>("/auth/mobile/login", {
        email: email.trim().toLowerCase(),
        password,
        clientId: MOBILE_CLIENT_ID,
        deviceName: `${Platform.OS} device`,
      });
      if ("challengeId" in response.data) return response.data;
      if (isSetPasswordChallenge(response.data)) return response.data;
      await this.storeMobileSession(response.data);
      return response.data.user;
    } catch (error) {
      // SEC1: never the error itself, whose request body holds the password
      console.error("[Auth] Login failed", isAxiosError(error) ? (error.response?.status ?? error.code) : "unknown");
      const message = getAuthErrorMessage(error);
      throw new Error(
        message.trim().toLowerCase() === "invalid credentials"
          ? "Incorrect email or password."
          : message,
      );
    }
  }

  async verifyEmail(challengeId: string, code: string): Promise<AuthenticatedUser> {
    try {
      const response = await this.api.post<LoginResponse>("/auth/mobile/login/verify-email", {
        challengeId,
        code,
        clientId: MOBILE_CLIENT_ID,
        deviceName: `${Platform.OS} device`,
      });
      await this.storeMobileSession(response.data);
      return response.data.user;
    } catch (error) {
      throw new Error(getAuthErrorMessage(error));
    }
  }

  /**
   * The first sign in: the temporary password from the email and the person's own, then signed in
   * like a normal mobile login. Errors keep their code (WRONG_CODE, CODE_EXPIRED, WEAK_PASSWORD).
   */
  async setFirstPassword(input: { email: string; temporaryPassword: string; newPassword: string }): Promise<AuthenticatedUser> {
    try {
      const response = await this.api.post<LoginResponse>("/auth/mobile/login/set-password", {
        email: input.email.trim().toLowerCase(),
        temporaryPassword: input.temporaryPassword,
        newPassword: input.newPassword,
        clientId: MOBILE_CLIENT_ID,
        deviceName: `${Platform.OS} device`,
      });
      await this.storeMobileSession(response.data);
      return response.data.user;
    } catch (error) {
      console.error("[Auth] Set password failed", isAxiosError(error) ? (error.response?.status ?? error.code) : "unknown");
      throw error;
    }
  }

  async resendEmailCode(challengeId: string): Promise<void> {
    try {
      await this.api.post("/auth/mobile/login/verify-email/resend", { challengeId });
    } catch (error) {
      throw new Error(getAuthErrorMessage(error));
    }
  }

  async requestPasswordReset(email: string): Promise<void> {
    try {
      await this.api.post("/auth/forgot-password", {
        email: email.trim().toLowerCase(),
      });
    } catch (error) {
      throw new Error(
        getAuthErrorMessage(error, "Unable to request a password reset."),
      );
    }
  }

  async verifyPasswordResetCode(email: string, otp: string): Promise<void> {
    try {
      await this.api.post("/auth/verify-otp", {
        email: email.trim().toLowerCase(),
        otp: otp.trim(),
      });
    } catch (error) {
      throw new Error(
        getAuthErrorMessage(error, "Unable to verify the reset code."),
      );
    }
  }

  async resetPassword(input: {
    email: string;
    otp: string;
    newPassword: string;
  }): Promise<void> {
    try {
      await this.api.post("/auth/reset-password", {
        email: input.email.trim().toLowerCase(),
        otp: input.otp.trim(),
        newPassword: input.newPassword,
      });
    } catch (error) {
      throw new Error(
        getAuthErrorMessage(error, "Unable to reset the password."),
      );
    }
  }

  private async storeMobileSession(answer: LoginResponse): Promise<void> {
    const { accessToken, refreshToken, user } = answer;
    if (!accessToken || !refreshToken || !isAuthenticatedUser(user)) {
        throw new Error("The backend returned an invalid login response");
    }
    // VRMS spec 0035, AC-1 and AC-4: the token is for the first system in `audiences`
    // (VMMS when an older welinc-auth sends none); the other system's token is fetched on use.
    const audiences = parseAudiences((user as { audiences?: unknown }).audiences) ?? ["VMMS"];
    const signedFor = audiences[0] ?? "VMMS";
    await clearStoredSession();
    await Promise.all([
        SecureStore.setItemAsync(accessTokenKey(signedFor), accessToken),
        SecureStore.setItemAsync(REFRESH_TOKEN_KEY, refreshToken),
        SecureStore.setItemAsync(USER_KEY, JSON.stringify(user)),
    ]);
    await rememberGrant(signedFor, { audiences, roles: user.roles });
  }

  /** The token the shared profile routes take: the first held system's (AC-2, Profile always shows). */
  private async profileToken(): Promise<string | null> {
    const audience = await profileAudience();
    return (
      (await SecureStore.getItemAsync(accessTokenKey(audience))) ??
      refreshAccessTokenFor(API_BASE_URL, audience).catch(() => null)
    );
  }

  /**
   * Restore an existing session. If the server is unreachable, retain the stored
   * user so already-synchronized data remains available offline.
   */
  async restoreSession(): Promise<AuthenticatedUser | null> {
    const [refreshToken, userJson] = await Promise.all([
      SecureStore.getItemAsync(REFRESH_TOKEN_KEY),
      SecureStore.getItemAsync(USER_KEY),
    ]);
    if (!refreshToken || !userJson) return null;

    let storedUser: AuthenticatedUser;
    try {
      const parsed: unknown = JSON.parse(userJson);
      if (!isAuthenticatedUser(parsed)) throw new Error("Invalid stored user");
      storedUser = parsed;
    } catch {
      await this.clearSession();
      return null;
    }

    try {
      // AC-4: refresh for the first held system; a system refused on the way is dropped
      // (mobileAudiences), and when none is left the session is over.
      for (;;) {
        const [audience] = (await readAudienceState()).audiences;
        if (!audience) {
          await this.clearSession();
          return null;
        }
        try {
          await refreshAccessTokenFor(API_BASE_URL, audience);
          return storedUser;
        } catch (error) {
          if (!(error instanceof SystemAccessLostError)) throw error;
        }
      }
    } catch (error) {
      // Build 5 (B1): the same rule as every refresh; a passing failure opens the saved session
      if (refreshFailureOf(error) === "signOut") {
        await this.clearSession();
        return null;
      }
      console.info("[Auth] Backend unavailable; restoring the offline session");
      return storedUser;
    }
  }

  getAccessToken(): Promise<string | null> {
    return SecureStore.getItemAsync(ACCESS_TOKEN_KEY);
  }

  async recordLogout(): Promise<void> {
    const [refreshToken, userJson] = await Promise.all([
      SecureStore.getItemAsync(REFRESH_TOKEN_KEY),
      SecureStore.getItemAsync(USER_KEY),
    ]);
    if (!refreshToken || !userJson) return;
    try {
      await this.api.post(
        "/auth/logout",
        { refreshToken, clientId: MOBILE_CLIENT_ID },
      );
    } catch (error) {
      console.warn("[Auth] Unable to record logout activity", error);
    }
  }

  async updateOwnProfile(
    profile: Pick<AuthenticatedUser, "name" | "contact">,
  ): Promise<AuthenticatedUser> {
    const token = await this.profileToken();
    if (!token) throw new Error("Your session has expired. Please log in again.");

    const response = await this.api.patch<AuthenticatedUser>(
      "/auth/profile",
      { name: profile.name, contact: profile.contact },
      { headers: { Authorization: `Bearer ${token}` } },
    );

    if (!isAuthenticatedUser(response.data)) {
      throw new Error("The backend returned an invalid profile response");
    }

    await SecureStore.setItemAsync(USER_KEY, JSON.stringify(response.data));
    return response.data;
  }

  async changeOwnPassword(input: {
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
  }): Promise<void> {
    const token = await this.profileToken();
    if (!token) throw new Error("Please log in again.");
    await this.api.patch("/auth/profile/password", input, {
      headers: { Authorization: `Bearer ${token}` },
    });
  }

  /**
   * Deletes the signed in person's own account at once (welinc-auth `POST
   * /auth/profile/delete-account`). Every session ends; the caller clears the phone. Errors are
   * thrown as they come (WRONG_PASSWORD, ACCOUNT_LOCKED, IS_SUITE_ADMIN, LAST_ADMIN, RATE_LIMITED).
   */
  async deleteOwnAccount(password: string): Promise<{ deletedAt: string }> {
    const token = await this.profileToken();
    if (!token) throw new Error("Please log in again.");
    const response = await this.api.post<{ deletedAt: string }>(
      "/auth/profile/delete-account",
      { password },
      { headers: { Authorization: `Bearer ${token}` } },
    );
    return response.data;
  }

  async getChiefMechanics(): Promise<MobileUserSummary[]> {
    const token = await this.getAccessToken();
    if (!token) return [];

    try {
      const response = await this.api.get<unknown>("/mechanics", {
        headers: { Authorization: `Bearer ${token}` },
      });
      const users = Array.isArray(response.data)
        ? response.data
        : typeof response.data === "object" &&
            response.data !== null &&
            "users" in response.data
          ? (response.data as { users?: unknown }).users
          : [];

      return (Array.isArray(users) ? users : [])
        .map(toMobileUserSummary)
        .filter(
          (candidate): candidate is MobileUserSummary => candidate !== null,
        )
        .filter((candidate) => candidate.roles.some((role) =>
          role.system === "VMMS" && role.role === "CHIEF_MECHANIC" &&
          !(candidate as MobileUserSummary & { temporaryRoles?: string[] }).temporaryRoles?.includes(role.role)));
    } catch (error) {
      if (isAxiosError(error) && error.response?.status === 401) {
        return [];
      }
      console.warn("[Auth] Chief mechanic account lookup failed", error);
      return [];
    }
  }

  async updateMaintenanceProgress(
    scheduleId: string,
    progress: Record<string, unknown>,
  ): Promise<{
    status: string;
    workOrderProgress: Record<string, unknown>;
    repairReferral?: MobileRepairReferral | null;
  }> {
    const token = await this.getAccessToken();
    if (!token) throw new Error("Please log in again.");
    const response = await this.api.patch(
      `/maintenance-schedules/${scheduleId}/progress`, progress,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    return response.data;
  }

  async requestMaintenanceScheduleExtension(
    scheduleId: string,
    input: { reason: string },
  ): Promise<CreatedMaintenanceScheduleExtension> {
    const token = await this.getAccessToken();
    if (!token) throw new Error("Please log in again.");
    const response = await this.api.post<CreatedMaintenanceScheduleExtension>(
      `/maintenance-schedules/${encodeURIComponent(scheduleId)}/extensions`,
      { reason: input.reason.trim() },
      { headers: { Authorization: `Bearer ${token}` } },
    );
    return response.data;
  }

  async getMaintenanceScheduleExtensionHistory(
    scheduleId: string,
  ): Promise<MaintenanceScheduleExtensionHistory> {
    const token = await this.getAccessToken();
    if (!token) throw new Error("Please log in again.");
    const response = await this.api.get<MaintenanceScheduleExtensionHistory>(
      `/maintenance-schedules/${encodeURIComponent(scheduleId)}/extensions`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    return response.data;
  }

  async cancelMaintenanceScheduleExtension(
    scheduleId: string,
    requestId: string,
  ): Promise<MaintenanceScheduleExtensionRequest> {
    const token = await this.getAccessToken();
    if (!token) throw new Error("Please log in again.");
    const response = await this.api.delete<MaintenanceScheduleExtensionRequest>(
      `/maintenance-schedules/${encodeURIComponent(scheduleId)}/extensions/${encodeURIComponent(requestId)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    return response.data;
  }

  async uploadMaintenanceAttachment(
    scheduleId: string,
    itemId: string,
    file: { uri: string; name: string; type: string },
  ): Promise<{ id: string; name: string; sizeMb: number; contentType: string; storageName: string }> {
    const token = await this.getAccessToken();
    if (!token) throw new Error("Please log in again.");
    const body = new FormData();
    body.append("itemId", itemId);
    body.append("file", file as unknown as Blob);
    const response = await this.api.post(
      `/maintenance-schedules/${scheduleId}/attachments`,
      body,
      { headers: { Authorization: `Bearer ${token}`, "Content-Type": "multipart/form-data" } },
    );
    return response.data;
  }

  async deleteMaintenanceAttachment(scheduleId: string, attachmentId: string): Promise<void> {
    const token = await this.getAccessToken();
    if (!token) throw new Error("Please log in again.");
    await this.api.delete(
      `/maintenance-schedules/${scheduleId}/attachments/${attachmentId}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
  }

  async downloadMaintenanceAttachment(
    scheduleId: string,
    attachmentId: string,
  ): Promise<Uint8Array> {
    const token = await this.getAccessToken();
    if (!token) throw new Error("Please log in again.");
    const response = await this.api.get<ArrayBuffer>(
      `/maintenance-schedules/${scheduleId}/attachments/${attachmentId}`,
      {
        responseType: "arraybuffer",
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    return new Uint8Array(response.data);
  }

  async clearSession(): Promise<void> {
    await clearStoredSession();
  }

}

function isAuthenticatedUser(value: unknown): value is AuthenticatedUser {
  if (typeof value !== "object" || value === null) return false;
  const user = value as Partial<AuthenticatedUser>;
  return (
    typeof user.id === "string" &&
    typeof user.name === "string" &&
    typeof user.email === "string" &&
    Array.isArray(user.roles)
  );
}

function toMobileUserSummary(value: unknown): MobileUserSummary | null {
  if (typeof value !== "object" || value === null) return null;

  const candidate = value as BackendUserSummary;
  if (typeof candidate.id !== "string" || typeof candidate.name !== "string") {
    return null;
  }

  const rawRoles = Array.isArray(candidate.roles)
    ? candidate.roles
    : typeof candidate.role === "string" ? [candidate.role] : [];
  const roles = rawRoles.flatMap((item) => {
    if (typeof item === "string") return [{ role: item, system: "VMMS" }];
    if (typeof item !== "object" || item === null) return [];
    const role = item as { role?: unknown; system?: unknown };
    return typeof role.role === "string"
      ? [{ role: role.role, system: typeof role.system === "string" ? role.system : "VMMS" }]
      : [];
  });
  const temporaryRoles = Array.isArray(candidate.temporaryRoles)
    ? candidate.temporaryRoles.filter((role): role is string => typeof role === "string")
    : [];
  const id = typeof candidate.userId === "string" ? candidate.userId : candidate.id;
  return typeof id === "string" ? { id, name: candidate.name, roles, temporaryRoles } : null;
}

/**
 * SEC2: what a mechanic reads when sign in or a reset fails. No server address or status code: a
 * dropped connection and a timeout read the same, a server fault says it is ours, and a 4xx keeps
 * the server's own message (wrong password, expired code).
 */
export function getAuthErrorMessage(error: unknown, fallback = "Unable to sign in"): string {
  if (!isAxiosError(error)) {
    return error instanceof Error ? error.message : fallback;
  }
  if (!error.response) return "Can't connect. Check your signal and try again.";
  if (error.response.status >= 500) return "Something went wrong on our side. Try again in a minute.";

  const data: unknown = error.response.data;
  if (typeof data === "object" && data !== null && "message" in data) {
    const message = (data as { message?: unknown }).message;
    if (typeof message === "string") return message;
    if (Array.isArray(message)) {
      const lines = message.filter((item) => typeof item === "string");
      if (lines.length) return lines.join("\n");
    }
  }
  return fallback;
}

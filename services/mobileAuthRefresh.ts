import axios, { isAxiosError, type AxiosInstance, type InternalAxiosRequestConfig } from 'axios';
import * as SecureStore from 'expo-secure-store';
import {
  AUDIENCES_KEY,
  SYSTEM_ROLES_KEY,
  loseAudience,
  parseAudiences,
  readAudienceState,
  rememberGrant,
  type MobileAudience,
} from './mobileAudiences';

export { AUDIENCES_KEY, SYSTEM_ROLES_KEY, parseAudiences, type MobileAudience };

export const ACCESS_TOKEN_KEY = 'vmms_access_token';
export const REFRESH_TOKEN_KEY = 'vmms_refresh_token';
export const USER_KEY = 'vmms_authenticated_user';
export const MOBILE_CLIENT_ID = 'vmms-mobile';
// VRMS spec 0035, AC-4: one access token per system, one shared refresh token
export const VRMS_ACCESS_TOKEN_KEY = 'vrms_access_token';
const ACCESS_KEYS: Record<MobileAudience, string> = {
  VMMS: ACCESS_TOKEN_KEY,
  VRMS: VRMS_ACCESS_TOKEN_KEY,
};

export function accessTokenKey(audience: MobileAudience): string {
  return ACCESS_KEYS[audience];
}

/** A refresh refused for one system (403 NO_SYSTEM_ACCESS or APP_NOT_ALLOWED): hide it, keep the session. */
export class SystemAccessLostError extends Error {
  constructor(readonly audience: MobileAudience, readonly code: string) {
    super(`This account can no longer use ${audience} on this app.`);
    this.name = 'SystemAccessLostError';
  }
}

/** The refresh POST gives up after this, so one stalled connection never holds every request. */
export const REFRESH_TIMEOUT_MS = 15_000;
const NO_REFRESH_TOKEN = 'Your session has expired. Please sign in again.';

/** What a failed refresh means: this system only, the whole session, or a passing failure. */
export type RefreshFailure = 'lostAccess' | 'signOut' | 'transient';

/**
 * Only the sign in service saying no ends the session (no refresh token, 400 invalid_grant, 401).
 * A timeout, a dead spot, a 5xx or an odd answer keeps every token for the next try.
 */
export function refreshFailureOf(error: unknown): RefreshFailure {
  if (error instanceof SystemAccessLostError) return 'lostAccess';
  if (!isAxiosError(error)) {
    return error instanceof Error && error.message === NO_REFRESH_TOKEN ? 'signOut' : 'transient';
  }
  const status = error.response?.status;
  const data = error.response?.data as { error?: unknown } | undefined;
  if (status === 401 || (status === 400 && data?.error === 'invalid_grant')) return 'signOut';
  return 'transient';
}

// The app listens so an ended session signs out at once, instead of staying on screen with no tokens
const sessionEndedListeners = new Set<() => void>();
export function subscribeSessionEnded(listener: () => void): () => void {
  sessionEndedListeners.add(listener);
  return () => {
    sessionEndedListeners.delete(listener);
  };
}

type RefreshableRequest = InternalAxiosRequestConfig & { _vmmsRefreshRetried?: boolean };
type TokenAnswer = {
  access_token: string;
  refresh_token: string;
  user?: { audiences?: unknown; roles?: unknown };
};

// Counts sign outs, so work that was in flight across one can tell and keeps its answer to itself
let epoch = 0;

export function sessionEpoch(): number {
  return epoch;
}

// Not the "session expired" message: that one would sign out whoever signed in meanwhile
const SIGNED_OUT_MEANWHILE = 'Signed out while refreshing.';

// Each refresh rotates the one refresh token, so refreshes for any system run one at a time.
// A second ask for the same system while one is waiting shares it.
let refreshChain: Promise<unknown> = Promise.resolve();
const refreshInFlight: Partial<Record<MobileAudience, Promise<string>>> = {};

export function refreshAccessTokenFor(apiBaseUrl: string, audience: MobileAudience): Promise<string> {
  const waiting = refreshInFlight[audience];
  if (waiting) return waiting;
  const run = refreshChain.then(() => runRefresh(apiBaseUrl, audience));
  refreshChain = run.catch(() => undefined);
  const shared = run.finally(() => {
    if (refreshInFlight[audience] === shared) delete refreshInFlight[audience];
  });
  refreshInFlight[audience] = shared;
  return shared;
}

export function refreshAccessToken(apiBaseUrl: string): Promise<string> {
  return refreshAccessTokenFor(apiBaseUrl, 'VMMS');
}

async function runRefresh(apiBaseUrl: string, audience: MobileAudience): Promise<string> {
  const started = epoch;
  const refreshToken = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
  if (!refreshToken) throw new Error(NO_REFRESH_TOKEN);
  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: MOBILE_CLIENT_ID,
    audience,
  });
  let response;
  try {
    response = await axios.post<TokenAnswer>(
      `${apiBaseUrl.replace(/\/$/, '')}/auth/token`,
      form.toString(),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: REFRESH_TIMEOUT_MS },
    );
  } catch (error) {
    if (epoch !== started) throw new Error(SIGNED_OUT_MEANWHILE);
    const code = lostAccessCode(error);
    if (code) {
      // AC-4: hide this system's tabs; the listeners sign out when none is left
      await loseAudience(audience);
      throw new SystemAccessLostError(audience, code);
    }
    throw error;
  }
  if (epoch !== started) throw new Error(SIGNED_OUT_MEANWHILE);
  if (!response.data.access_token || !response.data.refresh_token) {
    throw new Error('The sign in service returned an invalid refreshed session.');
  }
  await Promise.all([
    SecureStore.setItemAsync(ACCESS_KEYS[audience], response.data.access_token),
    SecureStore.setItemAsync(REFRESH_TOKEN_KEY, response.data.refresh_token),
  ]);
  await rememberGrant(audience, response.data.user);
  return response.data.access_token;
}

/** The 403 codes that mean "this system, not the session" (contract 0001, section 5). */
export function lostAccessCode(error: unknown): string | null {
  if (!isAxiosError(error) || error.response?.status !== 403) return null;
  const code = (error.response.data as { code?: unknown } | undefined)?.code;
  return code === 'NO_SYSTEM_ACCESS' || code === 'APP_NOT_ALLOWED' ? code : null;
}

/** Every token and the stored session, for sign out and an ended session. */
export async function clearStoredSession(): Promise<void> {
  epoch += 1;
  await Promise.all([
    SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY),
    SecureStore.deleteItemAsync(VRMS_ACCESS_TOKEN_KEY),
    SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY),
    SecureStore.deleteItemAsync(USER_KEY),
    SecureStore.deleteItemAsync(AUDIENCES_KEY),
    SecureStore.deleteItemAsync(SYSTEM_ROLES_KEY),
  ]);
}

/** The system whose token the shared profile routes use: the first one the person holds. */
export async function profileAudience(): Promise<MobileAudience> {
  return (await readAudienceState()).audiences[0] ?? 'VMMS';
}

function isAuthRoute(url?: string) {
  return Boolean(url && (
    url.includes('/auth/mobile/login') ||
    url.includes('/auth/forgot-password') ||
    url.includes('/auth/verify-otp') ||
    url.includes('/auth/reset-password') ||
    url.includes('/auth/token') ||
    url.includes('/auth/logout')
  ));
}

export function installMobileAuthRefresh(api: AxiosInstance, apiBaseUrl: string) {
  api.interceptors.request.use((config) => {
    const url = config.url ?? '';
    if (url.startsWith('/auth/') || url.startsWith('http://') || url.startsWith('https://')) {
      return config;
    }
    if (url.startsWith('/vmms/')) return config;
    if (url.startsWith('/analytics/')) {
      config.url = `/vmms/analytics${url.slice('/analytics'.length)}`;
    } else if (url.startsWith('/workorders')) {
      config.url = `/vmms/analytics${url}`;
    } else {
      config.url = `/vmms${url.startsWith('/') ? url : `/${url}`}`;
    }
    return config;
  });

  api.interceptors.response.use(
    (response) => response,
    async (error: unknown) => {
      if (!isAxiosError(error)) return Promise.reject(error);
      const config = error.config as RefreshableRequest | undefined;
      if (error.response?.status !== 401 || !config || config._vmmsRefreshRetried || isAuthRoute(config.url)) {
        return Promise.reject(error);
      }
      config._vmmsRefreshRetried = true;
      try {
        // The profile routes take any of the person's systems; everything else here is VMMS's
        const accessToken = await refreshAccessTokenFor(
          apiBaseUrl,
          config.url?.startsWith('/auth/profile') ? await profileAudience() : 'VMMS',
        );
        config.headers.Authorization = `Bearer ${accessToken}`;
        if (config.url?.includes('/auth/logout')) {
          const latestRefreshToken = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
          config.data = JSON.stringify({ refreshToken: latestRefreshToken, clientId: MOBILE_CLIENT_ID });
        }
        return await api.request(config);
      } catch (refreshError) {
        // AC-4: a lost VMMS role hides VMMS's tabs but keeps the session (and the VRMS tab).
        // Build 5 (B1): only an answer that ends the session clears it; a passing failure keeps the tokens.
        if (refreshFailureOf(refreshError) === 'signOut') {
          await clearStoredSession().catch(() => undefined);
          for (const listener of sessionEndedListeners) listener();
        }
        return Promise.reject(refreshError);
      }
    },
  );
}

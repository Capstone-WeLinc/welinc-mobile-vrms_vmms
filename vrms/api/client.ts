import {
  create as createAxios,
  isAxiosError,
  type AxiosInstance,
  type InternalAxiosRequestConfig,
} from 'axios';
import * as SecureStore from 'expo-secure-store';

import { API_BASE_URL } from '../../services/AuthService';
import {
  VRMS_ACCESS_TOKEN_KEY,
  refreshAccessTokenFor,
} from '../../services/mobileAuthRefresh';
import { classifyRefreshFailure, onVrmsUnauthorized } from './authRules';

// VRMS spec 0035, cross child contract: every VRMS call goes through this client, with the
// VRMS access token. It never calls `/vmms/`, and the VMMS client never calls `/vrms/`.

type Handlers = {
  /** The refresh for VRMS answered 403: hide the Repairs tab, keep the session (AC-4). */
  onVrmsAccessLost: () => void;
  /** The session is over: sign out. */
  onSessionEnded: () => void;
};

let handlers: Handlers = { onVrmsAccessLost: () => undefined, onSessionEnded: () => undefined };

export function setVrmsAuthHandlers(next: Handlers): void {
  handlers = next;
}

type VrmsRequest = InternalAxiosRequestConfig & { _vrmsRetried?: boolean };

async function vrmsToken(apiBaseUrl: string): Promise<string> {
  const stored = await SecureStore.getItemAsync(VRMS_ACCESS_TOKEN_KEY);
  return stored ?? refreshWithHandlers(apiBaseUrl);
}

async function refreshWithHandlers(apiBaseUrl: string): Promise<string> {
  try {
    return await refreshAccessTokenFor(apiBaseUrl, 'VRMS');
  } catch (error) {
    const failure = classifyRefreshFailure(error);
    if (failure === 'lostVrms') handlers.onVrmsAccessLost();
    if (failure === 'signOut') handlers.onSessionEnded();
    throw error;
  }
}

export function createVrmsClient(apiBaseUrl: string = API_BASE_URL): AxiosInstance {
  const api = createAxios({
    baseURL: apiBaseUrl,
    timeout: 15_000,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
  });

  api.interceptors.request.use(async (config) => {
    if (!config.url?.startsWith('/vrms/')) {
      throw new Error(`The VRMS client only calls /vrms/ routes, not ${config.url ?? '(none)'}.`);
    }
    config.headers.Authorization = `Bearer ${await vrmsToken(apiBaseUrl)}`;
    return config;
  });

  api.interceptors.response.use(
    (response) => response,
    async (error: unknown) => {
      if (!isAxiosError(error) || error.response?.status !== 401) throw error;
      const config = error.config as VrmsRequest | undefined;
      const code = (error.response.data as { code?: unknown } | undefined)?.code;
      if (onVrmsUnauthorized(code) === 'signOut') {
        handlers.onSessionEnded();
        throw error;
      }
      if (!config || config._vrmsRetried) throw error;
      config._vrmsRetried = true;
      await SecureStore.deleteItemAsync(VRMS_ACCESS_TOKEN_KEY);
      await refreshWithHandlers(apiBaseUrl);
      return api.request(config);
    },
  );

  return api;
}

export const vrmsApi = createVrmsClient();

/** True when the request never reached the server (offline, timeout). */
export function isOfflineError(error: unknown): boolean {
  return isAxiosError(error) && !error.response;
}

/** The server's message for a refused request, or a fallback. */
export function vrmsErrorMessage(error: unknown, fallback: string): string {
  if (isOfflineError(error)) return "You're offline.";
  if (isAxiosError(error)) {
    const message = (error.response?.data as { message?: unknown } | undefined)?.message;
    if (typeof message === 'string' && message) return message;
    if (Array.isArray(message) && typeof message[0] === 'string') return message[0];
  }
  return fallback;
}

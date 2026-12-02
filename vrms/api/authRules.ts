import { isAxiosError } from 'axios';
import { SystemAccessLostError } from '../../services/mobileAuthRefresh';

/** What a VRMS 401 means (VRMS spec 0035, AC-4). */
export type UnauthorizedAction = 'refresh' | 'signOut';

/** A 401 from a VRMS route: an ended session or inactive account signs out; anything else refreshes once. */
export function onVrmsUnauthorized(code: unknown): UnauthorizedAction {
  return code === 'SESSION_ENDED' || code === 'ACCOUNT_INACTIVE' ? 'signOut' : 'refresh';
}

/** What a failed VRMS token refresh means for the app. */
export type RefreshFailure = 'lostVrms' | 'signOut' | 'transient';

export function classifyRefreshFailure(error: unknown): RefreshFailure {
  if (error instanceof SystemAccessLostError) return 'lostVrms';
  if (!isAxiosError(error)) {
    // No refresh token stored: the session is gone
    return error instanceof Error && /sign in again/i.test(error.message) ? 'signOut' : 'transient';
  }
  const status = error.response?.status;
  if (!status) return 'transient';
  const data = error.response?.data as { error?: unknown; code?: unknown } | undefined;
  if (status === 400 && data?.error === 'invalid_grant') return 'signOut';
  if (status === 401) return 'signOut';
  return 'transient';
}

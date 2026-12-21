import Constants from 'expo-constants';
import * as Application from 'expo-application';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { REFRESH_TOKEN_KEY } from '../../services/mobileAuthRefresh';
import { finishPushTokenDrop } from '../../services/pushToken';
import { vrmsApi } from '../api/client';
import { isExpoPushToken, pushPermissionOf, type PushPermission } from '../logic/push';

// VRMS spec 0035, AC-18 and AC-19: this phone's Expo push token, registered with VRMS for the
// signed in person, and dropped from VRMS before sign out.

/** The Android channel the backend names on every VRMS push. */
export const ANDROID_CHANNEL = 'repairs';
const TOKEN_KEY = 'vrms_push_token';
const UNREGISTER_TIMEOUT_MS = 5000;

/** Pushes that arrive while the app is open still show as a banner (AC-21). */
export function configurePushPresentation(): void {
  Notifications.setNotificationHandler({
    // Build 5, B4a: a phone nobody is signed in to shows no one's pushes. The refresh token exists
    // only while someone is signed in, so it answers that without any app state.
    handleNotification: async () => {
      const signedIn = Boolean(await SecureStore.getItemAsync(REFRESH_TOKEN_KEY).catch(() => null));
      return { shouldShowBanner: signedIn, shouldShowList: signedIn, shouldPlaySound: signedIn, shouldSetBadge: false };
    },
  });
}

export async function readPushPermission(): Promise<PushPermission> {
  const current = await Notifications.getPermissionsAsync();
  return pushPermissionOf(current.status, current.canAskAgain);
}

function projectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return Constants.easConfig?.projectId ?? extra?.eas?.projectId;
}

export type RegisterResult = 'registered' | 'blocked' | 'unavailable';

/**
 * AC-18: asks for permission while the phone still allows it (Android 13 and later show the
 * system prompt once), then registers the token. Runs at every app start and every sign in; a
 * failure only means no push, never an error on screen.
 */
export async function registerPushDevice(): Promise<RegisterResult> {
  const result = await register();
  // Dev builds only: the outcome shows in Metro, since a failure is silent on screen
  if (__DEV__) console.log(`[push] register: ${result.outcome}`, result.detail ?? '');
  return result.outcome;
}

async function register(): Promise<{ outcome: RegisterResult; detail?: string }> {
  // Emulators and Expo Go get no remote push token
  if (!Device.isDevice || Platform.OS === 'web') return { outcome: 'unavailable', detail: 'no device' };
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL, {
        name: 'Repairs',
        importance: Notifications.AndroidImportance.HIGH,
      });
    }
    let permission = await readPushPermission();
    if (permission === 'ask') {
      const asked = await Notifications.requestPermissionsAsync();
      permission = pushPermissionOf(asked.status, asked.canAskAgain);
    }
    if (permission !== 'granted') return { outcome: 'blocked', detail: permission };
    const id = projectId();
    if (!id) return { outcome: 'unavailable', detail: 'no project id' };
    if (!(await finishPushTokenDrop())) return { outcome: 'unavailable', detail: 'old token not dropped yet' };
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id });
    if (!isExpoPushToken(token)) return { outcome: 'unavailable', detail: 'bad token' };
    await vrmsApi.put('/vrms/notifications/push-devices', {
      expoToken: token,
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      appVersion: Application.nativeApplicationVersion ?? undefined,
      deviceName: Device.modelName?.slice(0, 100) ?? undefined,
    });
    await SecureStore.setItemAsync(TOKEN_KEY, token);
    return { outcome: 'registered', detail: token };
  } catch (error) {
    return { outcome: 'unavailable', detail: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * AC-18: back in the app after turning notifications on in the phone's settings, register
 * without a restart. Never asks: it only registers a phone that is allowed and not yet registered.
 */
export async function registerIfNewlyAllowed(): Promise<void> {
  try {
    if (await SecureStore.getItemAsync(TOKEN_KEY)) return;
    if ((await readPushPermission()) === 'granted') await registerPushDevice();
  } catch {
    // Same as a failed register: no push, nothing on screen
  }
}

/**
 * AC-18: sign out drops this phone from VRMS first, so the next person on a shared phone gets
 * none of these pushes. Bounded and silent: a failed unregister never blocks sign out. False
 * when VRMS may still hold the token.
 */
export async function unregisterPushDevice(): Promise<boolean> {
  try {
    const token = await SecureStore.getItemAsync(TOKEN_KEY);
    if (!token) return true;
    await vrmsApi.post('/vrms/notifications/push-devices/unregister', { expoToken: token }, {
      timeout: UNREGISTER_TIMEOUT_MS,
    });
    return true;
  } catch {
    // The caller drops the phone's own token instead
    return false;
  } finally {
    await SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => undefined);
  }
}

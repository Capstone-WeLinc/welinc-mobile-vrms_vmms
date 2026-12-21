import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { registerVmmsPushToken, unregisterVmmsPushToken } from './NotificationService';
import { finishPushTokenDrop } from './pushToken';

const TOKEN_KEY = 'vmms_push_token';
const CHANNEL = 'vmms-alerts';

function projectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return Constants.easConfig?.projectId ?? extra?.eas?.projectId;
}

export async function registerVmmsPushDevice(): Promise<void> {
  if (!Device.isDevice || Platform.OS === 'web') return;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'VMMMS alerts',
      importance: Notifications.AndroidImportance.HIGH,
    });
  }
  let permission = await Notifications.getPermissionsAsync();
  if (permission.status !== 'granted' && permission.canAskAgain) {
    permission = await Notifications.requestPermissionsAsync();
  }
  if (permission.status !== 'granted') return;
  const id = projectId();
  if (!id || !(await finishPushTokenDrop())) return;
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id });
  await registerVmmsPushToken(token, Platform.OS === 'ios' ? 'ios' : 'android');
  await SecureStore.setItemAsync(TOKEN_KEY, token);
}

/** False when VMMS may still hold the token. */
export async function unregisterVmmsPushDevice(): Promise<boolean> {
  try {
    const token = await SecureStore.getItemAsync(TOKEN_KEY);
    if (token) await unregisterVmmsPushToken(token);
    return true;
  } catch {
    // Removing a device must not block sign out.
    return false;
  } finally {
    await SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => undefined);
  }
}

export async function registerVmmsPushDeviceIfAllowed(): Promise<void> {
  try {
    if (await SecureStore.getItemAsync(TOKEN_KEY)) return;
    if ((await Notifications.getPermissionsAsync()).status === 'granted') {
      await registerVmmsPushDevice();
    }
  } catch {
    // Push registration remains optional when the device or network is unavailable.
  }
}

export const vmmsPushAndroidChannel = CHANNEL;

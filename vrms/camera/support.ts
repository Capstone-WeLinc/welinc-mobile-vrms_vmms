import { requireOptionalNativeModule } from 'expo';

// F-3: the multi shot camera needs expo-camera's native module, which an APK built before it
// (build 5) does not have. Importing expo-camera there throws, so the camera screen is loaded
// only after this check, and without the module the Take photo button keeps the one photo flow.

let known: boolean | null = null;

/** Whether the native camera module is in this APK; a failed lookup counts as no. */
export function cameraModulePresent(lookup: (name: string) => unknown = requireOptionalNativeModule): boolean {
  try {
    return lookup('ExpoCamera') != null;
  } catch {
    return false;
  }
}

export function hasInAppCamera(): boolean {
  if (known === null) known = cameraModulePresent();
  return known;
}

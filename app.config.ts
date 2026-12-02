import type { ConfigContext, ExpoConfig } from 'expo/config';

// VRMS spec 0035, AC-24: app.json holds the config; this file only adds what can't be static.
// Firebase's google-services.json (needed for push on Android) is never in the repo: EAS builds
// get it from the secret file variable GOOGLE_SERVICES_JSON. Without it the app builds and runs
// without push.
export default ({ config }: ConfigContext): ExpoConfig => {
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON;
  return {
    ...(config as ExpoConfig),
    android: {
      ...config.android,
      ...(googleServicesFile ? { googleServicesFile } : {}),
    },
  };
};

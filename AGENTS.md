# Expo HAS CHANGED

Read the exact versioned docs at https://docs.expo.dev/versions/v56.0.0/ before writing any code.

## Builds and updates

- `runtimeVersion` is the app version (`app.json`, `expo.version`): bump that version with every new native package, then build a new APK. JavaScript only changes reach installed APKs by themselves (`.github/workflows/eas-update.yml` publishes each merge to `development` to the `preview` channel).
- Offline: the app's one conflict rule and the VRMS tables are in [OFFLINE_DATABASE.md](OFFLINE_DATABASE.md).

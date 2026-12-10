# Expo HAS CHANGED

Read the exact versioned docs at https://docs.expo.dev/versions/v56.0.0/ before writing any code.

## Builds and updates

- `runtimeVersion` is the app version (`app.json`, `expo.version`): bump that version with every new native package, then build a new APK. JavaScript only changes reach installed APKs by themselves (`.github/workflows/eas-update.yml` publishes each merge to `development` to the `preview` channel).
- After each native build, run the `publish-apk` workflow (Actions, Run workflow) with the APK link from the EAS build page and the build number. It publishes a GitHub release with the APK, and `releases/latest` is the link the VRMS dashboard's phone app card shows (VRMS spec 0047, AC-23).
- Android nav bar: `app.json`'s `androidNavigationBar` key does nothing on SDK 56 (edge to edge). The `expo-navigation-bar` plugin sets the button style; the bar has no background colour.
- Offline: the app's one conflict rule and the VRMS tables are in [OFFLINE_DATABASE.md](OFFLINE_DATABASE.md).

## App rules

- Anything new the phone keeps for the signed in person (a table, a SecureStore key, a cache folder, a module level copy) must be cleared in `clearUserData` (`services/userData.ts`), so the next person on the same phone never sees it.
- No system `Alert`: confirms use `components/ConfirmSheet.tsx`, feedback uses `showToast` (`vrms/ui/feedback`). Typed input goes in a full screen form; sheets hold tap only choices.

// The Expo default, plus the ids that let Sentry match a crash to its source maps (VRMS spec 0025).
const { getSentryExpoConfig } = require("@sentry/react-native/metro");

module.exports = getSentryExpoConfig(__dirname);

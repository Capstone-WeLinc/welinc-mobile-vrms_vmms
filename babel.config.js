// The Expo default, plus no console output in release and over the air bundles: React Native
// still sends console.* to the device log (logcat) there, where any app with log access or a
// USB cable can read it. Metro says which bundle it builds through the caller's isDev.
module.exports = function (api) {
  const release = api.caller((caller) => caller?.isDev === false);
  return {
    presets: ["babel-preset-expo"],
    plugins: release ? ["transform-remove-console"] : [],
  };
};

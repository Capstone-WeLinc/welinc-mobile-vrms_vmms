const { withAndroidManifest } = require("@expo/config-plugins");

// Plain HTTP works only in the development profile; every other build refuses it. A debug build made
// on a computer (expo run:android) still reaches a local server: the template's debug manifest allows it.
module.exports = function withAndroidCleartextTraffic(config) {
  return withAndroidManifest(config, (config) => {
    const application = config.modResults.manifest.application?.[0];
    if (!application) {
      throw new Error("Android manifest is missing an application element");
    }

    const development = process.env.EAS_BUILD_PROFILE === "development";
    application.$["android:usesCleartextTraffic"] = String(development);
    return config;
  });
};
